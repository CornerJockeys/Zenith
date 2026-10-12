import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearQuarantineCase,
  openManualQuarantineCase,
  submitQuarantineRecoveryAttempt,
} from '../backend/api/src/quarantine.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql']
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);

const sqlite = new DatabaseSync(':memory:');
for (const migration of migrations) sqlite.exec(migration);

function d1Result(changes = 0) {
  return { success: true, meta: { changes } };
}

function createD1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              const result = db.prepare(sql).run(...values);
              return d1Result(Number(result.changes ?? 0));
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

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const now = 1_800_000_000;
const actorAccountId = '11111111-1111-4111-8111-111111111111';
const targetAccountId = '22222222-2222-4222-8222-222222222222';

const insertPlayer = sqlite.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id,
    membership_status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
);

insertPlayer.run(
  'Zenith',
  1,
  '100000000000000001',
  'Security Staff',
  'SecurityStaff',
  `https://trackmania.io/#/player/${actorAccountId}`,
  actorAccountId,
  '100000000000000001',
  now,
  now,
);

insertPlayer.run(
  'Zenith',
  2,
  '100000000000000002',
  'Target User',
  'TargetDriver',
  `https://trackmania.io/#/player/${targetAccountId}`,
  targetAccountId,
  '100000000000000001',
  now,
  now,
);

sqlite.prepare(
  `INSERT INTO league_settings (
    league_id, setting_key, setting_json, updated_by_tmid_number, updated_at
  ) VALUES (?, ?, ?, ?, ?)`,
).run(
  'Zenith',
  'discord.role.quarantine',
  JSON.stringify('1551850500184612999'),
  1,
  now,
);

const db = createD1Adapter(sqlite);
const env = {
  OPS_CONTROL_DB: db,
  DISCORD_BOT_TOKEN: 'test-token',
};

const originalFetch = globalThis.fetch;
const discordCalls = [];
globalThis.fetch = async (url, init = {}) => {
  discordCalls.push({ url: String(url), method: String(init.method ?? 'GET') });
  return new Response(null, { status: 204 });
};

try {
  const openRequest = new Request('https://zenith.test/quarantine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tmidNumber: 2,
      reason: 'Manual security test',
    }),
  });

  const opened = await openManualQuarantineCase(
    openRequest,
    env,
    db,
    'Zenith',
    1,
  );
  assert(opened.status === 201, 'quarantine case did not open');

  const openedBody = await opened.json();
  const caseId = openedBody.case?.caseId;
  assert(caseId, 'quarantine case id missing');
  assert(openedBody.case.tmid === 'TM2', 'quarantine target was not TM2');

  const storedOpen = sqlite
    .prepare('SELECT status, tmid_number FROM quarantine_cases WHERE case_id = ?')
    .get(caseId);
  assert(storedOpen?.status === 'open', 'quarantine case was not stored as open');
  assert(storedOpen?.tmid_number === 2, 'quarantine case lost canonical TMID');

  const wrongAttempt = await submitQuarantineRecoveryAttempt(
    new Request('https://zenith.test/recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: '33333333-3333-4333-8333-333333333333',
      }),
    }),
    db,
    'Zenith',
    '100000000000000002',
  );
  const wrongBody = await wrongAttempt.json();
  assert(wrongAttempt.ok && wrongBody.matched === false, 'wrong identity challenge did not fail');

  const correctAttempt = await submitQuarantineRecoveryAttempt(
    new Request('https://zenith.test/recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: targetAccountId }),
    }),
    db,
    'Zenith',
    '100000000000000002',
  );
  const correctBody = await correctAttempt.json();
  assert(correctAttempt.ok && correctBody.matched === true, 'correct identity challenge did not pass');

  const verified = sqlite
    .prepare('SELECT status FROM quarantine_cases WHERE case_id = ?')
    .get(caseId);
  assert(verified?.status === 'identity_verified', 'identity verification did not update case state');

  const clearRequest = new Request('https://zenith.test/quarantine/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 'Identity verified by challenge.' }),
  });

  const cleared = await clearQuarantineCase(
    clearRequest,
    env,
    db,
    'Zenith',
    1,
    caseId,
  );
  assert(cleared.ok, 'quarantine case did not clear');

  const storedClear = sqlite
    .prepare('SELECT status, cleared_by_tmid_number FROM quarantine_cases WHERE case_id = ?')
    .get(caseId);
  assert(storedClear?.status === 'cleared', 'quarantine case was not marked cleared');
  assert(storedClear?.cleared_by_tmid_number === 1, 'clearance actor was not stored by TMID');

  assert(
    discordCalls.some((call) => call.method === 'PUT' && call.url.includes('/roles/1551850500184612999')),
    'quarantine role was not applied through Discord',
  );
  assert(
    discordCalls.some((call) => call.method === 'DELETE' && call.url.includes('/roles/1551850500184612999')),
    'quarantine role was not removed through Discord',
  );

  const recoveryColumns = sqlite
    .prepare("SELECT name FROM pragma_table_info('quarantine_recovery_attempts')")
    .all()
    .map((row) => row.name);
  assert(
    !recoveryColumns.some((name) => String(name).includes('account')),
    'quarantine recovery table persists account-id material',
  );

  const attempts = sqlite
    .prepare('SELECT matched FROM quarantine_recovery_attempts WHERE case_id = ? ORDER BY attempted_at')
    .all(caseId);
  assert(attempts.length === 2, 'unexpected recovery attempt count');
  assert(attempts.some((row) => row.matched === 0), 'failed recovery attempt was not recorded');
  assert(attempts.some((row) => row.matched === 1), 'successful recovery attempt was not recorded');

  console.log('Quarantine workflow contract checks passed.');
  console.log('- canonical TMID case identity: verified');
  console.log('- Discord role apply/remove: verified');
  console.log('- private pass/fail recovery: verified');
  console.log('- account ID is not persisted in recovery attempts: verified');
} finally {
  globalThis.fetch = originalFetch;
}
