import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkCommunityMembership,
  processExpiredAssignments,
  reconcileRoleMappingChange,
  syncFranchiseAssignmentRoles,
  syncLeagueMemberRole,
  syncRegisteredRole,
  syncStaffAssignmentRoles,
} from '../backend/api/src/discord-role-sync.js';
import {
  FRANCHISE_SYNC_GUILD_ID,
  LEAGUE_GUILD_ID,
  STAFF_GUILD_ID,
} from '../backend/api/src/discord-platform.js';
import {
  ensureFranchiseDiscordRole,
} from '../backend/api/src/franchise-discord-sync.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(repoRoot, 'backend', 'api', 'migrations');
const migrations = await Promise.all(
  ['0001_ops_control.sql', '0002_player_registry.sql', '0003_ticketing.sql', '0004_beta_operations.sql', '0005_franchise_discord_sync.sql', '0108_community_membership_observations.sql', '0110_registered_role_sync_state.sql']
    .map((name) => readFile(path.join(migrationsDir, name), 'utf8')),
);

const sqlite = new DatabaseSync(':memory:');
for (const migration of migrations) sqlite.exec(migration);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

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

const now = Math.floor(Date.now() / 1000);
const accountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

sqlite.prepare(
  `INSERT INTO player_records (
    league_id, tmid_number, discord_user_id, discord_name, tm_name,
    tmio_url, tm_account_id, created_by_discord_user_id,
    membership_status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
).run(
  'Zenith',
  7,
  '100000000000000007',
  'Role Test',
  'RoleDriver',
  `https://trackmania.io/#/player/${accountId}`,
  accountId,
  '100000000000000007',
  now,
  now,
);

sqlite.prepare(
  `INSERT INTO staff_departments (
    league_id, department_key, display_name, discord_role_id,
    status, created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
).run(
  'Zenith',
  'ops',
  'Operations',
  '1551850500184612101',
  7,
  now,
  now,
);

sqlite.prepare(
  `INSERT INTO franchises (
    league_id, franchise_key, display_name, short_name, discord_role_id, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
).run(
  'Zenith',
  'summit',
  'Summit',
  'SUM',
  '1551850500184612200',
  7,
  now,
  now,
);

sqlite.prepare(
  `INSERT INTO franchises (
    league_id, franchise_key, display_name, short_name, status,
    created_by_tmid_number, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
).run('Zenith', 'caldera', 'Caldera', 'CAL', 7, now, now);

const settings = [
  ['discord.role.league_member', '1551850500184612102'],
  ['discord.role.staff.member', '1551850500184612103'],
  ['discord.role.staff.temp', '1551850500184612104'],
  ['discord.role.franchise.gm', '1551850500184612105'],
];

for (const [key, value] of settings) {
  sqlite.prepare(
    `INSERT INTO league_settings (
      league_id, setting_key, setting_json, updated_by_tmid_number, updated_at
    ) VALUES (?, ?, ?, ?, ?)`,
  ).run('Zenith', key, JSON.stringify(value), 7, now);
}

sqlite.prepare(
  `INSERT INTO staff_assignments (
    assignment_id, league_id, tmid_number, department, position,
    is_2ic, scope_type, is_temporary, starts_at, ends_at, status,
    granted_by_tmid_number, reviewed_by_tmid_number,
    created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 0, 'league', 1, ?, ?, 'active', ?, ?, ?, ?)`,
).run(
  'staff-role-test',
  'Zenith',
  7,
  'ops',
  'member',
  now - 100,
  now - 1,
  7,
  7,
  now - 100,
  now - 100,
);

sqlite.prepare(
  `INSERT INTO franchise_staff_assignments (
    assignment_id, league_id, tmid_number, franchise_key, position,
    is_temporary, starts_at, ends_at, status, granted_by_tmid_number,
    created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 'active', ?, ?, ?)`,
).run(
  'franchise-role-test',
  'Zenith',
  7,
  'summit',
  'gm',
  now - 100,
  now + 3600,
  7,
  now - 100,
  now - 100,
);

const db = createD1Adapter(sqlite);
const env = {
  OPS_CONTROL_DB: db,
  DISCORD_BOT_TOKEN: 'test-token',
};

const calls = [];
const originalFetch = globalThis.fetch;
const teamRoleId = '1551850500184612200';
let franchiseMemberNick = 'Role Test';
const franchiseMemberRoles = new Set();

globalThis.fetch = async (url, init = {}) => {
  const requestUrl = String(url);
  const method = String(init.method ?? 'GET');
  const body = init.body == null ? null : String(init.body);

  calls.push({
    url: requestUrl,
    method,
    body,
  });

  if (
    method === 'GET' &&
    requestUrl.endsWith(`/guilds/${FRANCHISE_SYNC_GUILD_ID}/roles`)
  ) {
    return Response.json([
      {
        id: teamRoleId,
        name: 'Summit',
        permissions: '0',
      },
    ]);

  }


  if (
    method === 'GET' &&
    requestUrl.includes(
      `/guilds/${FRANCHISE_SYNC_GUILD_ID}/members/100000000000000007`,
    )
  ) {
    return Response.json({
      nick: franchiseMemberNick,
      roles: [...franchiseMemberRoles],
      user: {
        id: '100000000000000007',
        username: 'Role Test',
        global_name: 'Role Test',
      },
    });
  }

  if (
    requestUrl.includes(
      `/guilds/${FRANCHISE_SYNC_GUILD_ID}/members/100000000000000007/roles/`,
    )
  ) {
    const roleId = requestUrl.split('/').at(-1);
    if (method === 'PUT') franchiseMemberRoles.add(roleId);
    if (method === 'DELETE') franchiseMemberRoles.delete(roleId);
    return new Response(null, { status: 204 });
  }

  if (
    method === 'PATCH' &&
    requestUrl.endsWith(
      `/guilds/${FRANCHISE_SYNC_GUILD_ID}/members/100000000000000007`,
    )
  ) {
    const payload = JSON.parse(body ?? '{}');
    franchiseMemberNick =
      payload.nick == null ? 'Role Test' : String(payload.nick);
    return Response.json({ nick: payload.nick });
  }

  return new Response(null, { status: 204 });
};

try {
  const beforeMemberSync = calls.length;
  const addMember = await syncLeagueMemberRole(env, db, 'Zenith', 7, true);
  const removeMember = await syncLeagueMemberRole(env, db, 'Zenith', 7, false);
  assert(addMember.externallyManaged && removeMember.externallyManaged, 'Member must be externally managed');
  await reconcileRoleMappingChange(env, db, 'Zenith', 'discord.role.league_member', '1551850500184612102', '1551850500184612199');
  assert(calls.length === beforeMemberSync, 'Member role must never be mutated');
  const memberCheck = (roles, pending = false) => checkCommunityMembership(env, db, 'Zenith', '100000000000000007', async () => Response.json({roles, pending}));
  assert((await memberCheck(['1551850500184612102'])).member, 'Configured Member role must grant access');
  assert(!(await memberCheck([])).member, 'Missing Member role must deny access');
  assert(!(await memberCheck(['1551850500184612102'], true)).member, 'Pending rules acceptance must deny access');
  const unavailable = await checkCommunityMembership(env, db, 'Zenith', '100000000000000007', async () => new Response(null, {status: 429}));
  assert(!unavailable.ok && !unavailable.member, 'Discord failure must fail closed');

  const unconfiguredRole = await ensureFranchiseDiscordRole(
    env,
    db,
    'Zenith',
    'caldera',
  );
  assert(
    unconfiguredRole.unconfigured === true,
    'unconfigured franchise role mapping was not reported',
  );
  assert(
    !calls.some((call) =>
      call.method === 'POST' &&
      call.url.endsWith(`/guilds/${FRANCHISE_SYNC_GUILD_ID}/roles`)
    ),
    'franchise sync attempted to create a Discord role',
  );

  await syncFranchiseAssignmentRoles(
    env,
    db,
    'Zenith',
    'franchise-role-test',
    true,
  );
  assert(
    calls.some((call) =>
      call.method === 'PUT' &&
      call.url.includes(`/guilds/${LEAGUE_GUILD_ID}/members/`) &&
      call.url.includes('/roles/1551850500184612105')
    ),
    'franchise GM role was not added',
  );

  assert(
    franchiseMemberRoles.has(teamRoleId),
    'franchise team role was not added',
  );
  assert(
    franchiseMemberNick === 'SUM | Role Test',
    'franchise nickname prefix was not applied',
  );

  const linkedRole = sqlite.prepare(
    `SELECT discord_role_id
     FROM franchises
     WHERE league_id = ? AND franchise_key = ?`,
  ).get('Zenith', 'summit');
  assert(
    linkedRole?.discord_role_id === teamRoleId,
    'configured Discord franchise role mapping was not preserved',
  );

  const callsBeforeExpiry = calls.length;
  await processExpiredAssignments(env, db, 'Zenith');

  const ended = sqlite.prepare(
    `SELECT status FROM staff_assignments
     WHERE assignment_id = ?`,
  ).get('staff-role-test');
  assert(ended?.status === 'ended', 'expired staff assignment was not ended');

  assert(
    calls.slice(callsBeforeExpiry).some((call) =>
      call.method === 'DELETE' &&
      call.url.includes(`/guilds/${STAFF_GUILD_ID}/members/`) &&
      call.url.includes('/roles/1551850500184612101')
    ),
    'department role was not removed after expiry',
  );
  assert(
    calls.slice(callsBeforeExpiry).some((call) =>
      call.method === 'DELETE' &&
      call.url.includes(`/guilds/${STAFF_GUILD_ID}/members/`) &&
      call.url.includes('/roles/1551850500184612103')
    ),
    'staff position role was not removed after expiry',
  );

  assert(
    calls.slice(callsBeforeExpiry).some((call) =>
      call.method === 'DELETE' &&
      call.url.includes(`/guilds/${STAFF_GUILD_ID}/members/`) &&
      call.url.includes('/roles/1551850500184612104')
    ),
    'temporary staff role was not removed when the staff assignment expired',
  );

  sqlite.prepare(
    `UPDATE franchise_staff_assignments
     SET ends_at = ?, updated_at = ?
     WHERE assignment_id = ?`,
  ).run(now - 1, now, 'franchise-role-test');

  const callsBeforeFranchiseExpiry = calls.length;
  await processExpiredAssignments(env, db, 'Zenith');

  const franchiseEnded = sqlite.prepare(
    `SELECT status FROM franchise_staff_assignments
     WHERE assignment_id = ?`,
  ).get('franchise-role-test');
  assert(franchiseEnded?.status === 'ended', 'expired franchise assignment was not ended');

  assert(
    calls.slice(callsBeforeFranchiseExpiry).some((call) =>
      call.method === 'DELETE' &&
      call.url.includes(`/guilds/${LEAGUE_GUILD_ID}/members/`) &&
      call.url.includes('/roles/1551850500184612105')
    ),
    'franchise GM role was not removed after expiry',
  );
  assert(
    !calls.slice(callsBeforeFranchiseExpiry).some((call) =>
      call.url.includes('/roles/1551850500184612104')
    ),
    'franchise expiry touched the staff-server Temp role',
  );

  assert(
    !franchiseMemberRoles.has(teamRoleId),
    'franchise team role was not removed after final affiliation ended',
  );
  assert(
    franchiseMemberNick === 'Role Test',
    'original nickname was not restored after final affiliation ended',
  );

  // Registered is a derived free-agent role, not the externally managed Member role.
  const registeredRole='1552991795913433248';
  const seasonRole='1587689170766266559';
  const memberRole='1551850500184612102';
  const productionEnv={...env,ZENITH_COMPETITION_ENVIRONMENT:'production'};
  sqlite.prepare("INSERT INTO seasons(league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at) VALUES('Zenith','registration-test','Registration test','active',7,?,?)").run(now,now);
  sqlite.prepare("INSERT INTO season_registrations(league_id,season_id,tmid_number,status,registered_at,updated_at) VALUES('Zenith','registration-test',7,'active',?,?)").run(now,now);
  franchiseMemberRoles.add(memberRole);
  const startRegistered=calls.length;
  const added=await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(added.changed&&franchiseMemberRoles.has(registeredRole),'registered free agent did not receive Registered');
  assert(franchiseMemberRoles.has(seasonRole),'season registrant role missing');
  const matched=await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(matched.matched&&!matched.changed,'matching Registered role not recognized');
  assert(calls.slice(startRegistered).filter(c=>c.method==='PUT'&&c.url.endsWith('/roles/'+registeredRole)).length===1,'matching role was written again');
  sqlite.prepare("UPDATE season_registrations SET status='withdrawn',withdrawn_at=?,updated_at=? WHERE league_id='Zenith' AND season_id='registration-test' AND tmid_number=7").run(now,now);
  const removed=await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(removed.changed&&!franchiseMemberRoles.has(registeredRole),'withdrawn player retained Registered');
  assert(!franchiseMemberRoles.has(seasonRole),'withdrawn player retained season role');
  assert(franchiseMemberRoles.has(memberRole),'Registered reconciliation removed Member');
  sqlite.prepare("UPDATE season_registrations SET status='active',withdrawn_at=NULL WHERE league_id='Zenith' AND season_id='registration-test' AND tmid_number=7").run();
  await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(franchiseMemberRoles.has(registeredRole),'re-registration did not restore Registered');
  sqlite.prepare("UPDATE franchises SET discord_role_id=? WHERE league_id='Zenith' AND franchise_key='summit'").run(teamRoleId);
  franchiseMemberRoles.add(teamRoleId);
  await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(!franchiseMemberRoles.has(seasonRole)&&!franchiseMemberRoles.has(registeredRole),'team role holder retained free-agent or tryout role');
  franchiseMemberRoles.delete(teamRoleId);
  await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(franchiseMemberRoles.has(seasonRole)&&franchiseMemberRoles.has(registeredRole),'unaffiliated registrant did not regain both roles');
  sqlite.prepare("INSERT INTO season_roster_memberships(membership_id,league_id,season_id,franchise_key,tmid_number,status,joined_at,assigned_by_tmid_number,created_at,updated_at) VALUES('registered-test-roster','Zenith','registration-test','summit',7,'active',?,7,?,?)").run(now,now,now);
  const beforeSigned=calls.length;
  const signed=await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(signed.matched&&!franchiseMemberRoles.has(seasonRole)&&!franchiseMemberRoles.has(registeredRole),'signed registrant retained free-agent or tryout role');
  assert(calls.slice(beforeSigned).filter(c=>['PUT','DELETE'].includes(c.method)).length===2,'signing should remove both roles');
  sqlite.prepare("UPDATE season_roster_memberships SET status='ended',left_at=?,updated_at=? WHERE membership_id='registered-test-roster'").run(now,now);
  await syncRegisteredRole(productionEnv,db,'Zenith',7);
  assert(franchiseMemberRoles.has(seasonRole)&&franchiseMemberRoles.has(registeredRole),'released active registrant did not regain both roles');
  const beforeSandbox=calls.length;
  assert((await syncRegisteredRole({...productionEnv,ZENITH_COMPETITION_ENVIRONMENT:'testing'},db,'Zenith',7)).skipped&&calls.length===beforeSandbox,'testing role reconciliation reached Discord');
  assert(calls.slice(startRegistered).filter(c=>['PUT','DELETE'].includes(c.method)).every(c=>c.url.endsWith('/roles/'+registeredRole)||c.url.endsWith('/roles/'+seasonRole)),'registration touched a role other than Registered');
  console.log('- Registered add, no redundant writes, withdrawal, restore and signed role removal: verified');

  console.log('Discord role synchronization contract checks passed.');
  console.log('- League Member add/remove: verified');
  console.log('- role mapping migration: verified');
  console.log('- franchise position role add/remove: verified');
  console.log('- franchise role auto-creation disabled: verified');
  console.log('- explicit franchise role mapping: verified');
  console.log('- franchise team role sync: verified');
  console.log('- franchise nickname apply/restore: verified');
  console.log('- temporary assignment expiry: verified');
  console.log('- league/staff guild routing: verified');
  console.log('- Temp Staff isolated from franchise positions: verified');
} finally {
  globalThis.fetch = originalFetch;
}
