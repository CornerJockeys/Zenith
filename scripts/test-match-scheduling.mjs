import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createScheduleProposal,
  respondToScheduleProposal,
} from '../backend/api/src/match-scheduling.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql', '0005_franchise_discord_sync.sql', '0006_match_intake.sql']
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
    async batch(statements) {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      return results;
    },
  };
}

const now = Math.floor(Date.now() / 1000);
const insertPlayer = sqlite.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id,
    membership_status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
);

for (const item of [
  {
    tmid: 10,
    discord: '100000000000000010',
    name: 'HomeGM',
    account: '10101010-1010-4010-8010-101010101010',
  },
  {
    tmid: 11,
    discord: '100000000000000011',
    name: 'AwayGM',
    account: '11111111-1111-4111-8111-111111111112',
  },
]) {
  insertPlayer.run(
    'Zenith',
    item.tmid,
    item.discord,
    item.name,
    item.name,
    `https://trackmania.io/#/player/${item.account}`,
    item.account,
    item.discord,
    now,
    now,
  );
}

sqlite.prepare(
  `INSERT INTO seasons (
    league_id, season_id, name, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES ('Zenith', 'beta', 'Beta Season', 'active', 10, ?, ?)`,
).run(now, now);

for (const [key, name, creator] of [
  ['home', 'Home Team', 10],
  ['away', 'Away Team', 11],
]) {
  sqlite.prepare(
    `INSERT INTO franchises (
      league_id, franchise_key, display_name, status,
      created_by_tmid_number, created_at, updated_at
    ) VALUES ('Zenith', ?, ?, 'active', ?, ?, ?)`,
  ).run(key, name, creator, now, now);
}

for (const [id, tmid, team] of [
  ['home-gm', 10, 'home'],
  ['away-gm', 11, 'away'],
]) {
  sqlite.prepare(
    `INSERT INTO franchise_staff_assignments (
      assignment_id, league_id, tmid_number, franchise_key, position,
      is_temporary, starts_at, status, granted_by_tmid_number,
      created_at, updated_at
    ) VALUES (?, 'Zenith', ?, ?, 'gm', 0, ?, 'active', ?, ?, ?)`,
  ).run(id, tmid, team, now - 60, tmid, now, now);
}

sqlite.prepare(
  `INSERT INTO matches (
    league_id, match_id, season_id, stage, round_key, division,
    home_team_key, away_team_key, status, created_at, updated_at
  ) VALUES (
    'Zenith', 'match-1', 'beta', 'regular', 'week-1', '2v2',
    'home', 'away', 'unscheduled', ?, ?
  )`,
).run(now, now);

const db = createD1Adapter(sqlite);
const env = { OPS_CONTROL_DB: db };
const proposedStartAt = now + 7200;

const proposalResponse = await createScheduleProposal(
  new Request('https://zenith.test/proposal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposedStartAt }),
  }),
  env,
  db,
  'Zenith',
  '100000000000000010',
  'match-1',
);
assert(proposalResponse.status === 201, 'schedule proposal creation failed');
const proposalBody = await proposalResponse.json();
const proposalId = proposalBody.proposal?.proposalId;
assert(proposalId, 'schedule proposal id missing');
assert(
  proposalBody.proposal?.proposedByTmidNumber === 10,
  'proposal actor was not attributed to TM10',
);

const homeAccept = await respondToScheduleProposal(
  new Request('https://zenith.test/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ response: 'accepted' }),
  }),
  env,
  db,
  'Zenith',
  '100000000000000010',
  proposalId,
);
assert(homeAccept.ok, 'home acceptance failed');
const homeBody = await homeAccept.json();
assert(homeBody.committed === false, 'single-team acceptance committed the match');

const awayAccept = await respondToScheduleProposal(
  new Request('https://zenith.test/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ response: 'accepted' }),
  }),
  env,
  db,
  'Zenith',
  '100000000000000011',
  proposalId,
);
assert(awayAccept.ok, 'away acceptance failed');
const awayBody = await awayAccept.json();
assert(awayBody.committed === true, 'two-team acceptance did not commit the match');

const match = sqlite.prepare(
  `SELECT status, scheduled_start_at, schedule_version
   FROM matches
   WHERE match_id = 'match-1'`,
).get();

assert(match?.status === 'scheduled', 'match was not marked scheduled');
assert(
  match?.scheduled_start_at === proposedStartAt,
  'official match time differs from accepted proposal',
);
assert(match?.schedule_version === 1, 'schedule version was not advanced');

const acknowledgements = sqlite.prepare(
  `SELECT team_key, tmid_number, response
   FROM match_schedule_acknowledgements
   WHERE proposal_id = ?
   ORDER BY team_key`,
).all(proposalId);

assert(acknowledgements.length === 2, 'both franchise acknowledgements were not stored');
assert(
  acknowledgements.some((row) =>
    row.team_key === 'home' &&
    row.tmid_number === 10 &&
    row.response === 'accepted'
  ),
  'home acknowledgement lost canonical TMID',
);
assert(
  acknowledgements.some((row) =>
    row.team_key === 'away' &&
    row.tmid_number === 11 &&
    row.response === 'accepted'
  ),
  'away acknowledgement lost canonical TMID',
);

console.log('Match scheduling contract checks passed.');
console.log('- TMID-backed proposal actor: verified');
console.log('- one acceptance does not commit: verified');
console.log('- two franchise acceptances commit: verified');
console.log('- official UTC timestamp and schedule version: verified');
