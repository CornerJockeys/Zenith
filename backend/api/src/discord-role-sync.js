import { DISCORD_GUILD_IDS } from "./discord-platform.js";
import { getLeagueSetting } from "./league-config.js";
import { getPlayerIdentityByTmid } from "./player-identity.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";

async function discordRoleRequest(env, discordUserId, roleId, method) {
  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  const guildId = String(DISCORD_GUILD_IDS[0] ?? "").trim();

  if (!token || !guildId || !roleId) {
    throw new Error("discord_role_sync_not_configured");
  }

  const response = await fetch(
    `${DISCORD_API_BASE}/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`,
    {
      method,
      headers: { Authorization: `Bot ${token}` },
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Discord role ${method} failed (${response.status}): ${body.slice(0, 300)}`,
    );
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

  await db
    .prepare(
      `INSERT INTO staff_inbox_items (
        item_id, league_id, category, owner_department, minimum_position,
        urgency, status, entity_type, entity_id, title, summary,
        created_at, updated_at
      ) VALUES (?, ?, 'system_errors', 'dev', 'member',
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
}

async function mappedRoleId(db, leagueId, settingKey) {
  const value = await getLeagueSetting(db, leagueId, settingKey);
  const roleId = String(value ?? "").trim();
  return /^\d{10,25}$/.test(roleId) ? roleId : "";
}

async function syncRole({
  env,
  db,
  leagueId,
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
      identity.discordUserId,
      roleId,
      add ? "PUT" : "DELETE",
    );
    return { changed: true, skipped: false };
  } catch (error) {
    console.error("Discord role sync failed", {
      leagueId,
      tmidNumber,
      roleId,
      add,
      entityType,
      entityId,
      message: error instanceof Error ? error.message : String(error),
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

export async function syncLeagueMemberRole(
  env,
  db,
  leagueId,
  tmidNumber,
  add,
) {
  const roleId = await mappedRoleId(
    db,
    leagueId,
    "discord.role.league_member",
  );
  return syncRole({
    env,
    db,
    leagueId,
    tmidNumber,
    roleId,
    add,
    entityType: "player",
    entityId: `TM${tmidNumber}`,
  });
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
          )) === 0 &&
          (await activeFranchiseStaffCount(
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
        tmidNumber,
        roleId: positionRoleId,
        add,
        entityType: "franchise_staff_assignment",
        entityId: assignmentId,
      });
    }
  }

  if (Number(row.is_temporary) === 1) {
    const tempRoleId = await mappedRoleId(
      db,
      leagueId,
      "discord.role.staff.temp",
    );

    if (tempRoleId) {
      const removeAllowed =
        add ||
        (
          (await activeStaffCount(
            db,
            leagueId,
            tmidNumber,
            "AND is_temporary = 1",
          )) === 0 &&
          (await activeFranchiseStaffCount(
            db,
            leagueId,
            tmidNumber,
            "AND is_temporary = 1",
          )) === 0
        );

      if (removeAllowed) {
        await syncRole({
          env,
          db,
          leagueId,
          tmidNumber,
          roleId: tempRoleId,
          add,
          entityType: "franchise_staff_assignment",
          entityId: assignmentId,
        });
      }
    }
  }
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
