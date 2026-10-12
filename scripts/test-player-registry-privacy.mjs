import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlePlayerRecordRequest } from '../backend/api/src/player-records.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql']
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);

const sqlite = new DatabaseSync(':memory:');
for (const migration of migrations) sqlite.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createD1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              const result = db.prepare(sql).run(...values);
              return { success: true, meta: { changes: Number(result.changes ?? 0) } };
            },
            async first() {
              return db.prepare(sql).get(...values) ?? null;
            },
            async all() {
              return { results: db.prepare(sql).all(...values) };
            },
          };
        },
      };
    },
  };
}

const now = 1_800_000_000;
const accountId = '77777777-7777-4777-8777-777777777777';
const discordId = '100000000000000077';

sqlite.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id,
    membership_status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
).run(
  'Zenith',
  7,
  discordId,
  'Private Discord Name',
  'PublicDriver',
  `https://trackmania.io/#/player/${accountId}`,
  accountId,
  discordId,
  now,
  now,
);

const env = {
  OPS_CONTROL_DB: createD1Adapter(sqlite),
  ZENITH_BOT_SERVICE_TOKEN: 'service-secret',
};

const authorizeMutation = async () => ({
  ok: false,
  response: new Response('not used', { status: 403 }),
});

async function call(pathname, authorization = '') {
  const headers = authorization
    ? { Authorization: authorization }
    : {};
  const request = new Request(`https://zenith.test${pathname}`, {
    method: 'GET',
    headers,
  });
  const url = new URL(request.url);

  return handlePlayerRecordRequest(
    request,
    url,
    env,
    'Zenith',
    authorizeMutation,
  );
}

const publicTmid = await call('/v1/players/tmid/TM7');
assert(publicTmid?.ok, 'public TMID lookup failed');
const publicBody = await publicTmid.json();

assert(publicBody.tmid === 'TM7', 'public TMID lookup lost TMID');
assert(publicBody.tmName === 'PublicDriver', 'public TMID lookup lost TM name');
assert(publicBody.membershipStatus === 'active', 'public lookup lost membership status');
assert(!Object.hasOwn(publicBody, 'accountId'), 'public lookup leaked accountId');
assert(!Object.hasOwn(publicBody, 'tmAccountId'), 'public lookup leaked tmAccountId');
assert(!Object.hasOwn(publicBody, 'discordId'), 'public lookup leaked discordId');
assert(!Object.hasOwn(publicBody, 'discordName'), 'public lookup leaked discordName');
assert(!Object.hasOwn(publicBody, 'tmioLink'), 'public lookup leaked TMIO identity URL');

const publicDiscord = await call(`/v1/players/discord/${discordId}`);
assert(publicDiscord?.status === 403, 'unauthenticated Discord lookup was allowed');

const internalDiscord = await call(
  `/v1/players/discord/${discordId}`,
  'Bearer service-secret',
);
assert(internalDiscord?.ok, 'service-authenticated Discord lookup failed');
const internalBody = await internalDiscord.json();

assert(internalBody.tmid === 'TM7', 'internal lookup lost TMID');
assert(internalBody.accountId === accountId, 'internal lookup lost accountId');
assert(internalBody.tmAccountId === accountId, 'internal lookup lost tmAccountId');
assert(internalBody.discordId === discordId, 'internal lookup lost Discord ID');
assert(
  internalBody.discordName === 'Private Discord Name',
  'internal lookup lost Discord display name',
);

const publicAccount = await call(`/v1/players/account/${accountId}`);
assert(publicAccount?.status === 403, 'unauthenticated account lookup was allowed');

console.log('Player registry privacy contract checks passed.');
console.log('- public TMID projection: verified');
console.log('- Discord/account lookup service auth: verified');
console.log('- private account and Discord identifiers: protected');
