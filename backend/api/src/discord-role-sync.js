import { diagnoseRoleAccess } from "./discord-role-access-diagnostic.js";
import { recordVerifiedCommunityMembership } from "./community-membership.js";
import {
  DISCORD_APPLICATION_ID,
  LEAGUE_GUILD_ID,
  STAFF_GUILD_ID,
} from "./discord-platform.js";
import { getLeagueSetting } from "./league-config.js";
import { getPlayerIdentityByTmid } from "./player-identity.js";
import {
  reconcileFranchiseDiscord,
  syncFranchiseDiscordMember,
} from "./franchise-discord-sync.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";

async function discordRoleRequest(
  env,
  guildId,
  discordUserId,
  roleId,
  method,
) {
  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  const targetGuildId = String(guildId ?? "").trim();

  if (!token || !targetGuildId || !roleId) {
    throw new Error("discord_role_sync_not_configured");
  }

  const response = await fetch(
    `${DISCORD_API_BASE}/guilds/${targetGuildId}/members/${discordUserId}/roles/${roleId}`,
    {
      method,
      headers: { Authorization: `Bot ${token}` },
    },
  );

  if (!response.ok) {
    const body = await response.text();
    const roleAccessDiagnostic = response.status === 403
      ? await diagnoseRoleAccess({ token, guildId: targetGuildId, roleId, expectedBotId: DISCORD_APPLICATION_ID })
      : null;
    const error = new Error(
      `Discord role ${method} failed (${response.status}): ${body.slice(0, 300)}`,
    );
    if (roleAccessDiagnostic) error.roleAccessDiagnostic = roleAccessDiagnostic;
    throw error;
  }
}

async function discordMemberExists(
  env,
  guildId,
  discordUserId,
) {
  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  const targetGuildId = String(guildId ?? "").trim();

  if (!token || !targetGuildId || !discordUserId) {
    return {
      ok: false,
      present: false,
      status: 0,
      error: "discord_member_check_not_configured",
    };
  }

  try {
    const response = await fetch(
      `${DISCORD_API_BASE}/guilds/${targetGuildId}/members/${discordUserId}`,
      {
        method: "GET",
        headers: { Authorization: `Bot ${token}` },
      },
    );

    if (response.ok) {
      return { ok: true, present: true, status: response.status };
    }

    const body = await response.text();
    if (response.status === 404) {
      return {
        ok: true,
        present: false,
        status: response.status,
      };
    }

    return {
      ok: false,
      present: false,
      status: response.status,
      error: body.slice(0, 300),
    };
  } catch (error) {
    return {
      ok: false,
      present: false,
      status: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function recordRoleSyncFailure(
  db,
  leagueId,
  {
    entityType,
    entityId,
    tmidNumber,
    roleId,
    operation,
    message,
  },
) {
  const now = Math.floor(Date.now() / 1000);
  const itemId = [
    "role-sync",
    entityType,
    entityId,
    roleId,
    operation,
  ].join(":");

  try {
    await db
      .prepare(
        `INSERT INTO staff_inbox_items (
          item_id, league_id, category, owner_department, minimum_position,
          urgency, status, entity_type, entity_id, title, summary,
          created_at, updated_at
        ) VALUES (?, ?, 'system', 'dev', 'member',
                  'high', 'open', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          status = 'open',
          summary = excluded.summary,
          resolution_note = NULL,
          resolved_by_tmid_number = NULL,
          resolved_at = NULL,
          updated_at = excluded.updated_at`,
      )
      .bind(
        itemId,
        leagueId,
        entityType,
        entityId,
        `Discord role sync failed — TM${tmidNumber}`,
        `${operation} role ${roleId} failed: ${String(message).slice(0, 500)}`,
        now,
        now,
      )
      .run();
  } catch (error) {
    console.error("Could not record Discord role sync failure", {
      leagueId,
      entityType,
      entityId,
      tmidNumber,
      roleId,
      operation,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function mappedRoleId(db, leagueId, settingKey) {
  const value = await getLeagueSetting(db, leagueId, settingKey);
  const roleId = String(value ?? "").trim();
  return /^\d{10,25}$/.test(roleId) ? roleId : "";
}

function roleGuildForSetting(settingKey) {
  if (
    settingKey === "discord.role.league_admin" ||
    settingKey.startsWith("discord.role.staff.")
  ) {
    return STAFF_GUILD_ID;
  }

  return LEAGUE_GUILD_ID;
}

async function syncRole({
  env,
  db,
  leagueId,
  guildId,
  tmidNumber,
  roleId,
  add,
  entityType,
  entityId,
}) {
  if (!roleId) return { changed: false, skipped: true };

  const identity = await getPlayerIdentityByTmid(
    db,
    leagueId,
    tmidNumber,
  );
  if (!identity) return { changed: false, skipped: true };

  try {
    await discordRoleRequest(
      env,
      guildId,
      identity.discordUserId,
      roleId,
      add ? "PUT" : "DELETE",
    );
    return { changed: true, skipped: false };
  } catch (error) {
    console.error("Discord role sync failed", {
      leagueId,
      guildId,
      tmidNumber,
      roleId,
      add,
      entityType,
      entityId,
      message: error instanceof Error ? error.message : String(error),
      ...(error?.roleAccessDiagnostic ? { roleAccessDiagnostic: error.roleAccessDiagnostic } : {}),
    });

    await recordRoleSyncFailure(db, leagueId, {
      entityType,
      entityId,
      tmidNumber,
      roleId,
      operation: add ? "add" : "remove",
      message: error instanceof Error ? error.message : String(error),
    });

    return { changed: false, skipped: false, failed: true };
  }
}

async function activeStaffCount(
  db,
  leagueId,
  tmidNumber,
  predicateSql = "",
  values = [],
) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM staff_assignments
       WHERE league_id = ?
         AND tmid_number = ?
         AND status = 'active'
         AND (ends_at IS NULL OR ends_at > ?)
         ${predicateSql}`,
    )
    .bind(leagueId, tmidNumber, now, ...values)
    .first();
  return Number(row?.count ?? 0);
}

async function activeFranchiseStaffCount(
  db,
  leagueId,
  tmidNumber,
  predicateSql = "",
  values = [],
) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM franchise_staff_assignments
       WHERE league_id = ?
         AND tmid_number = ?
         AND status = 'active'
         AND (ends_at IS NULL OR ends_at > ?)
         ${predicateSql}`,
    )
    .bind(leagueId, tmidNumber, now, ...values)
    .first();
  return Number(row?.count ?? 0);
}

// Community membership belongs exclusively to the rules bot.
// Retain the compatibility export for existing player-registry callers.
export async function syncLeagueMemberRole() {
  return { changed: false, skipped: true, externallyManaged: true };
}

// Fresh authoritative guild lookup; no OAuth cache or client-supplied roles.
export async function checkCommunityMembership(env, db, leagueId, discordUserId, fetchImpl = fetch) {
  const roleId = await mappedRoleId(db, leagueId, "discord.role.league_member");
  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  if (!roleId || !token || !/^\d{10,25}$/.test(String(discordUserId))) {
    return { ok: false, member: false, error: "membership_verification_unavailable" };
  }
  const observedAt=Date.now();
  try {
    const response = await fetchImpl(
      `${DISCORD_API_BASE}/guilds/${LEAGUE_GUILD_ID}/members/${discordUserId}`,
      { headers: { Authorization: `Bot ${token}` } },
    );
    if (response.status === 404) {
      const detail=await response.json();
      if(detail?.code!==10007)return {ok:false,member:false,error:"membership_verification_unavailable"};
      await recordVerifiedCommunityMembership(env,db,leagueId,discordUserId,roleId,false,observedAt);
      return { ok: true, member: false, present: false, roles: [] };
    }
    if (!response.ok) return { ok: false, member: false, error: "membership_verification_unavailable" };
    const member = await response.json();
    if (!Array.isArray(member?.roles)) return { ok: false, member: false, error: "membership_verification_unavailable" };
    const admitted=member.pending !== true && member.roles.map(String).includes(roleId);
    if(member.user?.bot!==true) await recordVerifiedCommunityMembership(env,db,leagueId,discordUserId,roleId,admitted,observedAt);
    return { ok: true, member: admitted, present: true, roles: member.roles.map(String) };
  } catch {
    return { ok: false, member: false, error: "membership_verification_unavailable" };
  }
}

// Registration and roster state determine both free-agent and tryout roles.
export async function syncRegisteredRole(env, db, leagueId, tmidNumber) {
  if (env?.ZENITH_COMPETITION_ENVIRONMENT !== "production") return { skipped: true };
  const identity=await getPlayerIdentityByTmid(db,leagueId,tmidNumber);
  if(!identity)return {skipped:true};
  const now=Math.floor(Date.now()/1000), token=crypto.randomUUID();
  await db.prepare(`INSERT INTO registered_role_sync_state(league_id,tmid_number,discord_user_id,status,last_attempt_at,next_retry_at)
    VALUES(?,?,?,'pending',?,?) ON CONFLICT DO NOTHING`).bind(leagueId,tmidNumber,identity.discordUserId,now,now).run();
  const lease=await db.prepare(`UPDATE registered_role_sync_state SET lease_token=?,lease_until=?,last_attempt_at=?
    WHERE league_id=? AND tmid_number=? AND lease_until<=?`).bind(token,now+180,now,leagueId,tmidNumber,now).run();
  if(Number(lease?.meta?.changes??0)!==1)return {skipped:true,busy:true};
  const previous=await db.prepare("SELECT * FROM registered_role_sync_state WHERE league_id=? AND tmid_number=? AND lease_token=?").bind(leagueId,tmidNumber,token).first();
  let roleId=null, desired=null, observed=null, verified=null, result;
  try {
    roleId=await mappedRoleId(db,leagueId,"discord.role.registered");
    const memberRoleId=await mappedRoleId(db,leagueId,"discord.role.league_member");
    if(!roleId||!memberRoleId||roleId===memberRoleId||roleId==="1551675104575098940"||roleId!=="1552991795913433248")
      throw Error("registered_role_mapping_invalid");
    const row=await db.prepare(`SELECT p.membership_status,
      EXISTS(SELECT 1 FROM season_registrations sr JOIN seasons s ON s.league_id=sr.league_id AND s.season_id=sr.season_id
        WHERE sr.league_id=p.league_id AND sr.tmid_number=p.tmid_number AND sr.status='active' AND s.status IN ('active','registration','planned')) AS registered,
      EXISTS(SELECT 1 FROM season_roster_memberships m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id
        WHERE m.league_id=p.league_id AND m.tmid_number=p.tmid_number AND m.status='active' AND (m.left_at IS NULL OR m.left_at>?)
        AND s.status IN ('active','registration','planned')) AS signed
      FROM player_records p WHERE p.league_id=? AND p.tmid_number=? AND p.discord_user_id=?`)
      .bind(now,leagueId,tmidNumber,identity.discordUserId).first();
    if(!row)throw Error("registered_identity_changed");
    const membership=await checkCommunityMembership(env,db,leagueId,identity.discordUserId);
    if(!membership.ok)throw Error("membership_verification_unavailable");
    verified=Math.floor(Date.now()/1000);
    const seasonRoleId=await mappedRoleId(db,leagueId,"discord.role.season_registrant");
    if(!seasonRoleId||seasonRoleId!=="1587689170766266559"||seasonRoleId===roleId||seasonRoleId===memberRoleId)
      throw Error("registered_role_mapping_invalid");
    const teamRoles=(await db.prepare("SELECT discord_role_id FROM franchises WHERE league_id=? AND status='active' AND discord_role_id IS NOT NULL")
      .bind(leagueId).all()).results??[];
    const hasTeamRole=teamRoles.some(team=>membership.roles.includes(String(team.discord_role_id).trim()));
    const seasonDesired=membership.member&&row.membership_status==="active"&&Boolean(row.registered)&&!Boolean(row.signed)&&!hasTeamRole;
    desired=Number(Boolean(seasonDesired));
    observed=Number(membership.roles.includes(roleId));
    let changedAny=false;
    for(const [id,present] of [[seasonRoleId,membership.roles.includes(seasonRoleId)],[roleId,Boolean(observed)]]){
      if(present===Boolean(desired))continue;
      const change=await syncRole({env,db,leagueId,guildId:LEAGUE_GUILD_ID,tmidNumber,roleId:id,
        add:Boolean(desired),entityType:"season_registration",entityId:`TM${tmidNumber}`});
      if(!change.changed)throw Error("registered_role_sync_failed");
      changedAny=true;
    }
    observed=desired;
    result={changed:changedAny,matched:true};
  }catch(error){
    const known=["registered_role_mapping_invalid","registered_identity_changed","membership_verification_unavailable","registered_role_sync_failed"];
    const code=known.includes(error?.message)?error.message:"registered_role_sync_unavailable";
    result={failed:true,error:code};
  }
  const finished=Math.floor(Date.now()/1000);
  const failures=result.failed?Number(previous?.failure_count??0)+1:0;
  const status=result.failed?"failed":result.transactionDeferred?"deferred":"matched";
  const saved=await db.prepare(`UPDATE registered_role_sync_state SET discord_user_id=?,role_id=?,desired=?,observed=?,status=?,
    last_verified_at=COALESCE(?,last_verified_at),failure_count=?,next_retry_at=?,last_error=?,lease_token=NULL,lease_until=0
    WHERE league_id=? AND tmid_number=? AND lease_token=?`)
    .bind(identity.discordUserId,roleId,desired,observed,status,verified,failures,result.failed?finished+Math.min(3600,300*2**Math.min(failures-1,4)):null,result.error??null,leagueId,tmidNumber,token).run();
  if(Number(saved?.meta?.changes??0)!==1)return {failed:true,error:"registered_sync_lease_lost"};
  if(result.matched){
    await db.prepare(`UPDATE staff_inbox_items SET status='resolved',resolution_note='Registered role reconciled',
      resolved_at=?,updated_at=? WHERE league_id=? AND entity_type='season_registration' AND entity_id=?
      AND item_id IN (?,?) AND status<>'resolved'`)
      .bind(finished,finished,leagueId,`TM${tmidNumber}`,`role-sync:season_registration:TM${tmidNumber}:${roleId}:add`,`role-sync:season_registration:TM${tmidNumber}:${roleId}:remove`).run();
  }
  return result;
}

export async function syncLeagueAdminRole(
  env,
  db,
  leagueId,
  tmidNumber,
  add,
) {
  if (!add) {
    const row = await db
      .prepare(
        `SELECT 1 AS active
         FROM league_admins
         WHERE league_id = ?
           AND tmid_number = ?
           AND status = 'active'
         LIMIT 1`,
      )
      .bind(leagueId, tmidNumber)
      .first();
    if (row?.active) return { changed: false, skipped: true };
  }

  const roleId = await mappedRoleId(
    db,
    leagueId,
    "discord.role.league_admin",
  );

  return syncRole({
    env,
    db,
    leagueId,
    guildId: STAFF_GUILD_ID,
    tmidNumber,
    roleId,
    add,
    entityType: "league_admin",
    entityId: `TM${tmidNumber}`,
  });
}

export async function syncStaffAssignmentRoles(
  env,
  db,
  leagueId,
  assignmentId,
  add,
) {
  const row = await db
    .prepare(
      `SELECT sa.*, sd.discord_role_id
       FROM staff_assignments sa
       LEFT JOIN staff_departments sd
         ON sd.league_id = sa.league_id
        AND sd.department_key = sa.department
       WHERE sa.league_id = ? AND sa.assignment_id = ?`,
    )
    .bind(leagueId, assignmentId)
    .first();

  if (!row) return;

  const tmidNumber = Number(row.tmid_number);
  const roles = [];

  const departmentRoleId = String(row.discord_role_id ?? "").trim();
  if (/^\d{10,25}$/.test(departmentRoleId)) {
    roles.push({
      roleId: departmentRoleId,
      removeAllowed: async () =>
        (await activeStaffCount(
          db,
          leagueId,
          tmidNumber,
          "AND department = ?",
          [String(row.department)],
        )) === 0,
    });
  }

  const positionRoleId = await mappedRoleId(
    db,
    leagueId,
    `discord.role.staff.${String(row.position)}`,
  );
  if (positionRoleId) {
    roles.push({
      roleId: positionRoleId,
      removeAllowed: async () =>
        (await activeStaffCount(
          db,
          leagueId,
          tmidNumber,
          "AND position = ?",
          [String(row.position)],
        )) === 0,
    });
  }

  if (Number(row.is_temporary) === 1) {
    const tempRoleId = await mappedRoleId(
      db,
      leagueId,
      "discord.role.staff.temp",
    );
    if (tempRoleId) {
      roles.push({
        roleId: tempRoleId,
        removeAllowed: async () =>
          (await activeStaffCount(
            db,
            leagueId,
            tmidNumber,
            "AND is_temporary = 1",
          )) === 0,
      });
    }
  }

  for (const role of roles) {
    if (!add && !(await role.removeAllowed())) continue;
    await syncRole({
      env,
      db,
      leagueId,
      guildId: STAFF_GUILD_ID,
      tmidNumber,
      roleId: role.roleId,
      add,
      entityType: "staff_assignment",
      entityId: assignmentId,
    });
  }
}

export async function syncFranchiseAssignmentRoles(
  env,
  db,
  leagueId,
  assignmentId,
  add,
) {
  const row = await db
    .prepare(
      `SELECT *
       FROM franchise_staff_assignments
       WHERE league_id = ? AND assignment_id = ?`,
    )
    .bind(leagueId, assignmentId)
    .first();

  if (!row) return;

  const tmidNumber = Number(row.tmid_number);
  const position = String(row.position);

  const positionRoleId = await mappedRoleId(
    db,
    leagueId,
    `discord.role.franchise.${position}`,
  );

  if (positionRoleId) {
    const removeAllowed =
      add ||
      (await activeFranchiseStaffCount(
        db,
        leagueId,
        tmidNumber,
        "AND position = ?",
        [position],
      )) === 0;

    if (removeAllowed) {
      await syncRole({
        env,
        db,
        leagueId,
        guildId: LEAGUE_GUILD_ID,
        tmidNumber,
        roleId: positionRoleId,
        add,
        entityType: "franchise_staff_assignment",
        entityId: assignmentId,
      });
    }
  }


  await syncFranchiseDiscordMember(
    env,
    db,
    leagueId,
    tmidNumber,
  );
}

export async function processExpiredAssignments(
  env,
  db,
  leagueId,
) {
  const now = Math.floor(Date.now() / 1000);

  const staff = await db
    .prepare(
      `SELECT assignment_id
       FROM staff_assignments
       WHERE league_id = ?
         AND status = 'active'
         AND ends_at IS NOT NULL
         AND ends_at <= ?
       LIMIT 100`,
    )
    .bind(leagueId, now)
    .all();

  for (const row of staff?.results ?? []) {
    await db
      .prepare(
        `UPDATE staff_assignments
         SET status = 'ended', updated_at = ?
         WHERE assignment_id = ? AND status = 'active'`,
      )
      .bind(now, row.assignment_id)
      .run();

    await syncStaffAssignmentRoles(
      env,
      db,
      leagueId,
      String(row.assignment_id),
      false,
    );
  }

  const franchise = await db
    .prepare(
      `SELECT assignment_id
       FROM franchise_staff_assignments
       WHERE league_id = ?
         AND status = 'active'
         AND ends_at IS NOT NULL
         AND ends_at <= ?
       LIMIT 100`,
    )
    .bind(leagueId, now)
    .all();

  for (const row of franchise?.results ?? []) {
    await db
      .prepare(
        `UPDATE franchise_staff_assignments
         SET status = 'ended', updated_at = ?
         WHERE assignment_id = ? AND status = 'active'`,
      )
      .bind(now, row.assignment_id)
      .run();

    await syncFranchiseAssignmentRoles(
      env,
      db,
      leagueId,
      String(row.assignment_id),
      false,
    );
  }
}

function normalizeRoleId(value) {
  const roleId = String(value ?? "").trim();
  return /^\d{10,25}$/.test(roleId) ? roleId : "";
}

async function targetTmidsForRoleSetting(
  db,
  leagueId,
  settingKey,
) {
  const now = Math.floor(Date.now() / 1000);
  let sql = "";
  let values = [leagueId];

  if (settingKey === "discord.role.league_member") {
    return [];
  } else if (settingKey === "discord.role.league_admin") {
    sql = `
      SELECT DISTINCT tmid_number
      FROM league_admins
      WHERE league_id = ?
        AND status = 'active'`;
  } else if (
    ["member", "lead", "head"].some(
      (position) => settingKey === `discord.role.staff.${position}`,
    )
  ) {
    const position = settingKey.slice("discord.role.staff.".length);
    sql = `
      SELECT DISTINCT tmid_number
      FROM staff_assignments
      WHERE league_id = ?
        AND position = ?
        AND status = 'active'
        AND (ends_at IS NULL OR ends_at > ?)`;
    values = [leagueId, position, now];
  } else if (settingKey === "discord.role.staff.temp") {
    sql = `
      SELECT DISTINCT tmid_number
      FROM staff_assignments
      WHERE league_id = ?
        AND is_temporary = 1
        AND status = 'active'
        AND (ends_at IS NULL OR ends_at > ?)`;
    values = [leagueId, now];
  } else if (
    ["gm", "agm", "captain"].some(
      (position) => settingKey === `discord.role.franchise.${position}`,
    )
  ) {
    const position = settingKey.slice("discord.role.franchise.".length);
    sql = `
      SELECT DISTINCT tmid_number
      FROM franchise_staff_assignments
      WHERE league_id = ?
        AND position = ?
        AND status = 'active'
        AND (ends_at IS NULL OR ends_at > ?)`;
    values = [leagueId, position, now];
  } else if (settingKey === "discord.role.quarantine") {
    sql = `
      SELECT DISTINCT tmid_number
      FROM quarantine_cases
      WHERE league_id = ?
        AND status IN ('open', 'identity_verified')`;
  } else {
    return [];
  }

  const result = await db.prepare(sql).bind(...values).all();
  return (result?.results ?? [])
    .map((row) => Number(row.tmid_number))
    .filter((tmidNumber) => Number.isSafeInteger(tmidNumber) && tmidNumber >= 1);
}

export async function reconcileRoleMappingChange(
  env,
  db,
  leagueId,
  settingKey,
  previousRoleId,
  nextRoleId,
) {
  if (settingKey === "discord.role.league_member") {
    return { targets: 0, removed: 0, added: 0, failures: 0 };
  }
  const previous = normalizeRoleId(previousRoleId);
  const next = normalizeRoleId(nextRoleId);
  if (previous === next) {
    return { targets: 0, removed: 0, added: 0 };
  }

  const targets = await targetTmidsForRoleSetting(
    db,
    leagueId,
    settingKey,
  );

  let removed = 0;
  let added = 0;
  let failures = 0;

  for (const tmidNumber of targets) {
    if (previous) {
      const result = await syncRole({
        env,
        db,
        leagueId,
        guildId: roleGuildForSetting(settingKey),
        tmidNumber,
        roleId: previous,
        add: false,
        entityType: "role_mapping",
        entityId: settingKey,
      });
      if (result.changed) removed += 1;
    }

    if (next) {
      const result = await syncRole({
        env,
        db,
        leagueId,
        guildId: roleGuildForSetting(settingKey),
        tmidNumber,
        roleId: next,
        add: true,
        entityType: "role_mapping",
        entityId: settingKey,
      });
      if (result.changed) added += 1;
      if (result.failed) failures += 1;
    }
  }

  return {
    targets: targets.length,
    removed,
    added,
    failures,
  };
}

export async function reconcileDepartmentRoleChange(
  env,
  db,
  leagueId,
  departmentKey,
  previousRoleId,
  nextRoleId,
) {
  const previous = normalizeRoleId(previousRoleId);
  const next = normalizeRoleId(nextRoleId);
  if (previous === next) {
    return { targets: 0, removed: 0, added: 0 };
  }

  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `SELECT DISTINCT tmid_number
       FROM staff_assignments
       WHERE league_id = ?
         AND department = ?
         AND status = 'active'
         AND (ends_at IS NULL OR ends_at > ?)`,
    )
    .bind(leagueId, departmentKey, now)
    .all();

  const targets = (result?.results ?? [])
    .map((row) => Number(row.tmid_number))
    .filter((tmidNumber) => Number.isSafeInteger(tmidNumber) && tmidNumber >= 1);

  let removed = 0;
  let added = 0;
  for (const tmidNumber of targets) {
    if (previous) {
      const removal = await syncRole({
        env,
        db,
        leagueId,
        guildId: STAFF_GUILD_ID,
        tmidNumber,
        roleId: previous,
        add: false,
        entityType: "staff_department",
        entityId: departmentKey,
      });
      if (removal.changed) removed += 1;
    }

    if (next) {
      const addition = await syncRole({
        env,
        db,
        leagueId,
        guildId: STAFF_GUILD_ID,
        tmidNumber,
        roleId: next,
        add: true,
        entityType: "staff_department",
        entityId: departmentKey,
      });
      if (addition.changed) added += 1;
    }
  }

  return {
    targets: targets.length,
    removed,
    added,
  };
}

const LEAGUE_ROLE_SETTINGS = Object.freeze([
  "discord.role.franchise.gm",
  "discord.role.franchise.agm",
  "discord.role.franchise.captain",
  "discord.role.quarantine",
]);

const STAFF_ROLE_SETTINGS = Object.freeze([
  "discord.role.league_admin",
  "discord.role.staff.member",
  "discord.role.staff.lead",
  "discord.role.staff.head",
  "discord.role.staff.temp",
]);

async function supersedeOpenDiscordSyncFailures(
  db,
  leagueId,
  scope,
) {
  const now = Math.floor(Date.now() / 1000);

  const scopePredicate =
    scope === "staff"
      ? `(
          entity_type IN ('staff_assignment', 'staff_department', 'league_admin')
          OR (
            entity_type IN ('role_reconcile', 'role_mapping')
            AND (
              entity_id = 'discord.role.league_admin'
              OR entity_id LIKE 'discord.role.staff.%'
              OR entity_id LIKE 'department:%'
            )
          )
        )`
      : `(
          item_id LIKE 'franchise-discord-sync:%'
          OR entity_type IN ('player', 'franchise_staff_assignment', 'quarantine_case', 'franchise')
          OR (
            entity_type IN ('role_reconcile', 'role_mapping')
            AND (
              entity_id = 'discord.role.league_member'
              OR entity_id = 'discord.role.quarantine'
              OR entity_id LIKE 'discord.role.franchise.%'
            )
          )
        )`;

  await db
    .prepare(
      `UPDATE staff_inbox_items
       SET status = 'resolved',
           resolution_note = 'Superseded by a newer Discord resync.',
           resolved_at = ?,
           updated_at = ?
       WHERE league_id = ?
         AND status <> 'resolved'
         AND category = 'system'
         AND ${scopePredicate}`,
    )
    .bind(now, now, leagueId)
    .run();
}

async function reconcileMappedRoles(
  env,
  db,
  leagueId,
  settingKeys,
) {
  let targets = 0;
  let added = 0;
  let failures = 0;

  for (const settingKey of settingKeys) {
    const roleId = await mappedRoleId(db, leagueId, settingKey);
    if (!roleId) continue;

    const tmids = await targetTmidsForRoleSetting(
      db,
      leagueId,
      settingKey,
    );
    targets += tmids.length;

    for (const tmidNumber of tmids) {
      const result = await syncRole({
        env,
        db,
        leagueId,
        guildId: roleGuildForSetting(settingKey),
        tmidNumber,
        roleId,
        add: true,
        entityType: "role_reconcile",
        entityId: settingKey,
      });

      if (result.changed) added += 1;
      if (result.failed) failures += 1;
    }
  }

  return { targets, added, failures };
}

async function reconcileDepartmentRoles(
  env,
  db,
  leagueId,
) {
  const now = Math.floor(Date.now() / 1000);
  const departments = await db
    .prepare(
      `SELECT department_key, discord_role_id
       FROM staff_departments
       WHERE league_id = ?
         AND status = 'active'
         AND discord_role_id IS NOT NULL`,
    )
    .bind(leagueId)
    .all();

  let targets = 0;
  let added = 0;
  let failures = 0;

  for (const department of departments?.results ?? []) {
    const roleId = normalizeRoleId(department.discord_role_id);
    if (!roleId) continue;

    const assignments = await db
      .prepare(
        `SELECT DISTINCT tmid_number
         FROM staff_assignments
         WHERE league_id = ?
           AND department = ?
           AND status = 'active'
           AND (ends_at IS NULL OR ends_at > ?)`,
      )
      .bind(
        leagueId,
        String(department.department_key),
        now,
      )
      .all();

    for (const row of assignments?.results ?? []) {
      const tmidNumber = Number(row.tmid_number);
      targets += 1;

      const result = await syncRole({
        env,
        db,
        leagueId,
        guildId: STAFF_GUILD_ID,
        tmidNumber,
        roleId,
        add: true,
        entityType: "role_reconcile",
        entityId: `department:${String(department.department_key)}`,
      });

      if (result.changed) added += 1;
      if (result.failed) failures += 1;
    }
  }

  return { targets, added, failures };
}

export async function reconcileLeagueDiscordRoles(
  env,
  db,
  leagueId,
) {
  await supersedeOpenDiscordSyncFailures(
    db,
    leagueId,
    "league",
  );

  const mapped = await reconcileMappedRoles(
    env,
    db,
    leagueId,
    LEAGUE_ROLE_SETTINGS,
  );

  const franchise = await reconcileFranchiseDiscord(
    env,
    db,
    leagueId,
  );

  return {
    scope: "league",
    guildId: LEAGUE_GUILD_ID,
    targets: mapped.targets + franchise.members,
    added: mapped.added + franchise.rolesAdded,
    failures: mapped.failures,
    franchise,
  };
}

async function activeStaffTmids(
  db,
  leagueId,
) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `SELECT DISTINCT tmid_number
       FROM (
         SELECT tmid_number
         FROM staff_assignments
         WHERE league_id = ?
           AND status = 'active'
           AND (ends_at IS NULL OR ends_at > ?)

         UNION

         SELECT tmid_number
         FROM league_admins
         WHERE league_id = ?
           AND status = 'active'
       )`,
    )
    .bind(leagueId, now, leagueId)
    .all();

  return (result?.results ?? [])
    .map((row) => Number(row.tmid_number))
    .filter(
      (tmidNumber) =>
        Number.isSafeInteger(tmidNumber) &&
        tmidNumber >= 1,
    );
}

async function checkStaffLeagueServerPresence(
  env,
  db,
  leagueId,
) {
  const tmids = await activeStaffTmids(db, leagueId);
  const missing = [];
  const errors = [];

  for (const tmidNumber of tmids) {
    const identity = await getPlayerIdentityByTmid(
      db,
      leagueId,
      tmidNumber,
    );

    if (!identity?.discordUserId) {
      errors.push({
        tmid: `TM${tmidNumber}`,
        message: "No linked Discord user.",
      });
      continue;
    }

    const result = await discordMemberExists(
      env,
      LEAGUE_GUILD_ID,
      identity.discordUserId,
    );

    if (result.ok && !result.present) {
      missing.push(`TM${tmidNumber}`);
      continue;
    }

    if (!result.ok) {
      errors.push({
        tmid: `TM${tmidNumber}`,
        status: result.status,
        message:
          result.error ??
          "Could not verify league-server membership.",
      });
    }
  }

  return {
    checked: tmids.length,
    missing,
    errors,
  };
}

export async function reconcileStaffDiscordRoles(
  env,
  db,
  leagueId,
) {
  await supersedeOpenDiscordSyncFailures(
    db,
    leagueId,
    "staff",
  );

  const [mapped, departments, leaguePresence] = await Promise.all([
    reconcileMappedRoles(
      env,
      db,
      leagueId,
      STAFF_ROLE_SETTINGS,
    ),
    reconcileDepartmentRoles(
      env,
      db,
      leagueId,
    ),
    checkStaffLeagueServerPresence(
      env,
      db,
      leagueId,
    ),
  ]);

  return {
    scope: "staff",
    guildId: STAFF_GUILD_ID,
    targets: mapped.targets + departments.targets,
    added: mapped.added + departments.added,
    failures: mapped.failures + departments.failures,
    leaguePresence,
  };
}

export async function reconcileAllDiscordRoles(
  env,
  db,
  leagueId,
) {
  const league = await reconcileLeagueDiscordRoles(
    env,
    db,
    leagueId,
  );
  const staff = await reconcileStaffDiscordRoles(
    env,
    db,
    leagueId,
  );

  return {
    targets: league.targets + staff.targets,
    added: league.added + staff.added,
    failures: league.failures + staff.failures,
    franchise: league.franchise,
    league,
    staff,
  };
}
