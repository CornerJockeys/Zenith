import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const playerRegistry = await readFile(path.join(migrationsDir, '0002_player_registry.sql'), 'utf8');
const betaOperations = await readFile(path.join(migrationsDir, '0004_beta_operations.sql'), 'utf8');

const db = new DatabaseSync(':memory:');
db.exec(playerRegistry);
db.exec(betaOperations);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const requiredTables = [
  'seasons',
  'league_maps',
  'season_maps',
  'applications',
  'season_registrations',
  'staff_assignments',
  'franchise_staff_assignments',
  'league_admins',
  'staff_inbox_items',
  'matches',
  'match_schedule_proposals',
  'match_schedule_acknowledgements',
  'quarantine_cases',
  'quarantine_recovery_attempts',
];

for (const table of requiredTables) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  assert(row?.name === table, `migration did not create ${table}`);
}

const now = 1_800_000_000;

db.prepare(
  `INSERT INTO seasons (
    league_id, season_id, name, status, created_by_discord_user_id, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
).run('Zenith', 'beta', 'Beta Season', 'active', '100000000000000001', now, now);

let secondActiveRejected = false;
try {
  db.prepare(
    `INSERT INTO seasons (
      league_id, season_id, name, status, created_by_discord_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('Zenith', 's1', 'Season 1', 'active', '100000000000000001', now, now);
} catch {
  secondActiveRejected = true;
}
assert(secondActiveRejected, 'multiple active seasons were allowed');

let invalid2icRejected = false;
try {
  db.prepare(
    `INSERT INTO staff_assignments (
      assignment_id, league_id, discord_user_id, department, position, is_2ic,
      scope_type, is_temporary, starts_at, status, granted_by_discord_user_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'staff-bad-2ic',
    'Zenith',
    '100000000000000002',
    'Ops',
    'member',
    1,
    'league',
    0,
    now,
    'active',
    '100000000000000001',
    now,
    now,
  );
} catch {
  invalid2icRejected = true;
}
assert(invalid2icRejected, '2IC was allowed without Lead position');

let tempWithoutEndRejected = false;
try {
  db.prepare(
    `INSERT INTO staff_assignments (
      assignment_id, league_id, discord_user_id, department, position, is_2ic,
      scope_type, is_temporary, starts_at, status, granted_by_discord_user_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'staff-bad-temp',
    'Zenith',
    '100000000000000003',
    'Ops',
    'lead',
    0,
    'league',
    1,
    now,
    'active',
    '100000000000000001',
    now,
    now,
  );
} catch {
  tempWithoutEndRejected = true;
}
assert(tempWithoutEndRejected, 'temporary assignment without end time was allowed');

db.prepare(
  `INSERT INTO matches (
    league_id, match_id, season_id, stage, round_key, division,
    home_team_key, away_team_key, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  'Zenith',
  'beta-week1-a-v-b',
  'beta',
  'regular',
  'week-1',
  '2v2',
  'team-a',
  'team-b',
  'unscheduled',
  now,
  now,
);

db.prepare(
  `INSERT INTO match_schedule_proposals (
    proposal_id, league_id, match_id, proposed_start_at, proposed_by_discord_user_id,
    proposer_team_key, status, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  'proposal-1',
  'Zenith',
  'beta-week1-a-v-b',
  now + 86400,
  '100000000000000010',
  'team-a',
  'open',
  now,
);

db.prepare(
  `INSERT INTO match_schedule_acknowledgements (
    proposal_id, team_key, discord_user_id, response, responded_at
  ) VALUES (?, ?, ?, ?, ?)`,
).run('proposal-1', 'team-a', '100000000000000010', 'accepted', now);

db.prepare(
  `INSERT INTO match_schedule_acknowledgements (
    proposal_id, team_key, discord_user_id, response, responded_at
  ) VALUES (?, ?, ?, ?, ?)`,
).run('proposal-1', 'team-b', '100000000000000011', 'accepted', now + 30);

let duplicateTeamAckRejected = false;
try {
  db.prepare(
    `INSERT INTO match_schedule_acknowledgements (
      proposal_id, team_key, discord_user_id, response, responded_at
    ) VALUES (?, ?, ?, ?, ?)`,
  ).run('proposal-1', 'team-b', '100000000000000012', 'accepted', now + 40);
} catch {
  duplicateTeamAckRejected = true;
}
assert(duplicateTeamAckRejected, 'multiple acknowledgements for one team/proposal were allowed');

console.log('Beta operations migration validation passed.');
console.log(`- tables: ${requiredTables.length}`);
console.log('- one active season per league: enforced');
console.log('- staff 2IC/temp constraints: enforced');
console.log('- scheduling acknowledgement uniqueness: enforced');
