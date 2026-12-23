import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');

const migrationNames = (await readdir(migrationsDir)).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
const migrations = await Promise.all(
  migrationNames
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
for (const [index, migration] of migrations.entries()) {
  try { db.exec(migration); } catch (error) {
    throw new Error(`Migration failed: ${migrationNames[index]}`, { cause: error });
  }
}
const violations = db.prepare('PRAGMA foreign_key_check').all();
if (violations.length) throw new Error(`Migration foreign key violations: ${JSON.stringify(violations)}`);
console.log(`Validated ${migrationNames.length} migrations on a fresh database.`);
// SQLite permits deferred name resolution in CREATE VIEW; compile the EOS
// views against the complete schema, not only the disposable unit fixtures.
for (const view of ['season_settlement_match_coverage','season_settlement_scrim_coverage','season_settlement_source_gaps','season_closing_source_gaps']) db.prepare(`SELECT * FROM ${view} LIMIT 0`).all();

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const requiredTables = [
  'seasons',
  'league_maps',
  'season_maps',
  'league_settings',
  'league_labels',
  'application_questions',
  'applications',
  'season_registrations',
  'staff_departments',
  'staff_assignments',
  'franchises',
  'franchise_discord_sync_state',
  'franchise_staff_assignments',
  'season_roster_memberships',
  'league_admins',
  'staff_inbox_items',
  'matches',
  'match_schedule_proposals',
  'match_schedule_acknowledgements',
  'match_checkin_prompts',
  'match_play_confirmations',
  'match_ncp_cases',
  'match_ncp_votes',
  'match_outcome_events',
  'match_submission_receipts',
  'match_room_assignments',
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

const playerInsert = db.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

for (let tmid = 1; tmid <= 20; tmid += 1) {
  const padded = String(tmid).padStart(12, '0');
  playerInsert.run(
    'Zenith',
    tmid,
    `1000000000000${padded.slice(-5)}`,
    `Discord ${tmid}`,
    `Driver ${tmid}`,
    `https://trackmania.io/#/player/00000000-0000-4000-8000-${padded}`,
    `00000000-0000-4000-8000-${padded}`,
    '100000000000000001',
    now,
    now,
  );
}

const membershipColumn = db
  .prepare("SELECT name FROM pragma_table_info('player_records') WHERE name = 'membership_status'")
  .get();
assert(membershipColumn?.name === 'membership_status', 'player membership_status column missing');

const ticketTmidColumn = db
  .prepare("SELECT name FROM pragma_table_info('tickets') WHERE name = 'opener_tmid_number'")
  .get();
assert(ticketTmidColumn?.name === 'opener_tmid_number', 'ticket TMID linkage column missing');

const auditTmidColumn = db
  .prepare("SELECT name FROM pragma_table_info('ops_audit_events') WHERE name = 'actor_tmid_number'")
  .get();
assert(auditTmidColumn?.name === 'actor_tmid_number', 'audit TMID actor column missing');

const franchiseDiscordRoleColumn = db
  .prepare("SELECT name FROM pragma_table_info('franchises') WHERE name = 'discord_role_id'")
  .get();
assert(
  franchiseDiscordRoleColumn?.name === 'discord_role_id',
  'franchise discord_role_id column missing',
);

db.prepare(
  `INSERT INTO seasons (
    league_id, season_id, name, status, created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
).run('Zenith', 'beta', 'Beta Season', 'active', 1, now, now);

let secondActiveRejected = false;
try {
  db.prepare(
    `INSERT INTO seasons (
      league_id, season_id, name, status, created_by_tmid_number, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('Zenith', 's1', 'Season 1', 'active', 1, now, now);
} catch {
  secondActiveRejected = true;
}
assert(secondActiveRejected, 'multiple active seasons were allowed');

db.prepare(
  `INSERT INTO staff_departments (
    league_id, department_key, display_name, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, 'active', ?, ?, ?)`,
).run('Zenith', 'ops', 'Operations', 1, now, now);

let invalid2icRejected = false;
try {
  db.prepare(
    `INSERT INTO staff_assignments (
      assignment_id, league_id, tmid_number, department, position, is_2ic,
      scope_type, is_temporary, starts_at, status, granted_by_tmid_number,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'staff-bad-2ic',
    'Zenith',
    2,
    'ops',
    'member',
    1,
    'league',
    0,
    now,
    'active',
    1,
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
      assignment_id, league_id, tmid_number, department, position, is_2ic,
      scope_type, is_temporary, starts_at, status, granted_by_tmid_number,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'staff-bad-temp',
    'Zenith',
    3,
    'ops',
    'lead',
    0,
    'league',
    1,
    now,
    'active',
    1,
    now,
    now,
  );
} catch {
  tempWithoutEndRejected = true;
}
assert(tempWithoutEndRejected, 'temporary assignment without end time was allowed');

db.prepare(
  `INSERT INTO franchises (
    league_id, franchise_key, display_name, short_name, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
).run('Zenith', 'team-a', 'Team A', 'A', 1, now, now);

db.prepare(
  `INSERT INTO franchises (
    league_id, franchise_key, display_name, short_name, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
).run('Zenith', 'team-b', 'Team B', 'B', 1, now, now);

db.prepare(
  `INSERT INTO franchise_staff_assignments (
    assignment_id, league_id, tmid_number, franchise_key, position,
    is_temporary, starts_at, status, granted_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 0, ?, 'active', ?, ?, ?)`,
).run('franchise-staff-1', 'Zenith', 10, 'team-a', 'gm', now, 1, now, now);

db.prepare(
  `INSERT INTO league_admins (
    league_id, tmid_number, status, granted_by_tmid_number,
    reason, granted_at, updated_at
  ) VALUES (?, ?, 'active', ?, ?, ?, ?)`,
).run('Zenith', 1, 1, 'bootstrap', now, now);

db.prepare(
  `INSERT INTO season_roster_memberships (
    membership_id, league_id, season_id, franchise_key, tmid_number,
    role_key, status, joined_at, assigned_by_tmid_number,
    created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'player', 'active', ?, ?, ?, ?)`,
).run(
  'roster-10',
  'Zenith',
  'beta',
  'team-a',
  10,
  now,
  1,
  now,
  now,
);

let duplicateRosterRejected = false;
try {
  db.prepare(
    `INSERT INTO season_roster_memberships (
      membership_id, league_id, season_id, franchise_key, tmid_number,
      role_key, status, joined_at, assigned_by_tmid_number,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'player', 'active', ?, ?, ?, ?)`,
  ).run(
    'roster-10-duplicate',
    'Zenith',
    'beta',
    'team-b',
    10,
    now,
    1,
    now,
    now,
  );
} catch {
  duplicateRosterRejected = true;
}
assert(
  duplicateRosterRejected,
  'one player could be active on multiple franchises in one season',
);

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
    proposal_id, league_id, match_id, proposed_start_at, proposed_by_tmid_number,
    proposer_team_key, status, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
).run(
  'proposal-1',
  'Zenith',
  'beta-week1-a-v-b',
  now + 86400,
  10,
  'team-a',
  'open',
  now,
);

db.prepare(
  `INSERT INTO match_schedule_acknowledgements (
    league_id, proposal_id, team_key, tmid_number, response, responded_at
  ) VALUES (?, ?, ?, ?, ?, ?)`,
).run('Zenith', 'proposal-1', 'team-a', 10, 'accepted', now);

db.prepare(
  `INSERT INTO match_schedule_acknowledgements (
    league_id, proposal_id, team_key, tmid_number, response, responded_at
  ) VALUES (?, ?, ?, ?, ?, ?)`,
).run('Zenith', 'proposal-1', 'team-b', 11, 'accepted', now + 30);

let duplicateTeamAckRejected = false;
try {
  db.prepare(
    `INSERT INTO match_schedule_acknowledgements (
      league_id, proposal_id, team_key, tmid_number, response, responded_at
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('Zenith', 'proposal-1', 'team-b', 12, 'accepted', now + 40);
} catch {
  duplicateTeamAckRejected = true;
}
assert(duplicateTeamAckRejected, 'multiple acknowledgements for one team/proposal were allowed');

let missingIdentityRejected = false;
try {
  db.prepare(
    `INSERT INTO franchise_staff_assignments (
      assignment_id, league_id, tmid_number, franchise_key, position,
      is_temporary, starts_at, status, granted_by_tmid_number, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 0, ?, 'active', ?, ?, ?)`,
  ).run('bad-franchise-staff', 'Zenith', 9999, 'team-b', 'gm', now, 1, now, now);
} catch {
  missingIdentityRejected = true;
}
assert(missingIdentityRejected, 'franchise authority accepted a nonexistent TMID');

console.log('Beta operations migration validation passed.');
console.log(`- tables: ${requiredTables.length}`);
console.log('- permanent player identity status: verified');
console.log('- tickets/audit TMID linkage: verified');
console.log('- one active season per league: enforced');
console.log('- staff 2IC/temp constraints: enforced');
console.log('- staff/admin/franchise authority foreign keys: enforced');
console.log('- scheduling acknowledgement uniqueness: enforced');
console.log('- one active franchise per player/season: enforced');
