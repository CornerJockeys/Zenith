import {
  getPlayerIdentityByDiscord,
  getPlayerIdentityByTmid,
} from "./player-identity.js";
import {
  reconcileDepartmentRoleChange,
  syncLeagueAdminRole,
  syncStaffAssignmentRoles,
} from "./discord-role-sync.js";

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
}

async function readJsonBody(request) {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

function safeKey(value, max = 64) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized || normalized.length > max) return "";
  return /^[a-z0-9][a-z0-9._-]*$/.test(normalized) ? normalized : "";
}

function textField(value, max, required = true) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) return "";
  if (normalized.length > max) return "";
  return normalized;
}

function publicDepartment(row) {
  return {
    departmentKey: String(row.department_key),
    displayName: String(row.display_name),
    discordRoleId:
      row.discord_role_id == null ? null : String(row.discord_role_id),
    status: String(row.status),
  };
}

function publicAssignment(row) {
  return {
    assignmentId: String(row.assignment_id),
    tmid: `TM${Number(row.tmid_number)}`,
    tmidNumber: Number(row.tmid_number),
    tmName: String(row.tm_name ?? ""),
    discordName: String(row.discord_name ?? ""),
    department: String(row.department),
    position: String(row.position),
    is2ic: Number(row.is_2ic) === 1,
    scopeType: String(row.scope_type),
    scopeKey: row.scope_key == null ? null : String(row.scope_key),
    temporary: Number(row.is_temporary) === 1,
    startsAt: Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
    status: String(row.status),
  };
}

function publicAdmin(row) {
  return {
    tmid: `TM${Number(row.tmid_number)}`,
    tmidNumber: Number(row.tmid_number),
    tmName: String(row.tm_name ?? ""),
    discordName: String(row.discord_name ?? ""),
    status: String(row.status),
    reason: String(row.reason ?? ""),
    grantedAt: Number(row.granted_at),
  };
}

async function activeAdminCount(db, leagueId) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM league_admins
       WHERE league_id = ? AND status = 'active'`,
    )
    .bind(leagueId)
    .first();

  return Number(row?.count ?? 0);
}

export async function canBootstrapLeagueAdmin(
  env,
  db,
  leagueId,
  discordUserId,
) {
  const expected = String(
    env?.ZENITH_BOOTSTRAP_ADMIN_DISCORD_ID ?? "",
  ).trim();

  if (!expected || expected !== String(discordUserId)) return false;
  if (await activeAdminCount(db, leagueId) > 0) return false;

  const identity = await getPlayerIdentityByDiscord(
    db,
    leagueId,
    discordUserId,
  );

  return Boolean(identity?.tmidNumber);
}

export async function bootstrapLeagueAdmin(
  env,
  db,
  leagueId,
  discordUserId,
) {
  const allowed = await canBootstrapLeagueAdmin(
    env,
    db,
    leagueId,
    discordUserId,
  );
  if (!allowed) return jsonError("bootstrap_admin_not_available", 403);

  const identity = await getPlayerIdentityByDiscord(
    db,
    leagueId,
    discordUserId,
  );
  if (!identity) return jsonError("zenith_identity_required", 403);

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO league_admins (
        league_id, tmid_number, status, granted_by_tmid_number,
        reason, granted_at, updated_at
      ) VALUES (?, ?, 'active', ?, 'Initial bootstrap admin', ?, ?)`,
    )
    .bind(
      leagueId,
      identity.tmidNumber,
      identity.tmidNumber,
      now,
      now,
    )
    .run();

  await syncLeagueAdminRole(
    env,
    db,
    leagueId,
    identity.tmidNumber,
    true,
  );

  return jsonNoStore({
    status: "ok",
    tmid: identity.tmid,
    bootstrapped: true,
  });
}

export async function getStaffAdminConfig(db, leagueId) {
  const [departments, assignments, admins] = await Promise.all([
    db
      .prepare(
        `SELECT *
         FROM staff_departments
         WHERE league_id = ?
         ORDER BY display_name, department_key`,
      )
      .bind(leagueId)
      .all(),
    db
      .prepare(
        `SELECT sa.*, p.tm_name, p.discord_name
         FROM staff_assignments sa
         INNER JOIN player_records p
           ON p.league_id = sa.league_id
          AND p.tmid_number = sa.tmid_number
         WHERE sa.league_id = ?
           AND sa.status = 'active'
           AND (sa.ends_at IS NULL OR sa.ends_at > ?)
         ORDER BY sa.department, sa.position, sa.starts_at`,
      )
      .bind(leagueId, Math.floor(Date.now() / 1000))
      .all(),
    db
      .prepare(
        `SELECT la.*, p.tm_name, p.discord_name
         FROM league_admins la
         INNER JOIN player_records p
           ON p.league_id = la.league_id
          AND p.tmid_number = la.tmid_number
         WHERE la.league_id = ?
           AND la.status = 'active'
         ORDER BY la.granted_at, la.tmid_number`,
      )
      .bind(leagueId)
      .all(),
  ]);

  return jsonNoStore({
    departments: (departments?.results ?? []).map(publicDepartment),
    assignments: (assignments?.results ?? []).map(publicAssignment),
    admins: (admins?.results ?? []).map(publicAdmin),
  });
}

export async function upsertStaffDepartment(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const departmentKey = safeKey(body.value?.departmentKey);
  const displayName = textField(body.value?.displayName, 100);
  const discordRoleId = textField(
    body.value?.discordRoleId,
    25,
    false,
  );

  if (!departmentKey) return jsonError("invalid_department_key", 400);
  if (!displayName) return jsonError("invalid_department_name", 400);
  if (discordRoleId && !/^\d{10,25}$/.test(discordRoleId)) {
    return jsonError("invalid_discord_role_id", 400);
  }

  const previous = await db
    .prepare(
      `SELECT discord_role_id
       FROM staff_departments
       WHERE league_id = ? AND department_key = ?`,
    )
    .bind(leagueId, departmentKey)
    .first();

  const previousRoleId = String(
    previous?.discord_role_id ?? "",
  ).trim();

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO staff_departments (
        league_id, department_key, display_name, discord_role_id,
        status, created_by_tmid_number, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(league_id, department_key) DO UPDATE SET
        display_name = excluded.display_name,
        discord_role_id = excluded.discord_role_id,
        status = 'active',
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      departmentKey,
      displayName,
      discordRoleId || null,
      actorTmidNumber,
      now,
      now,
    )
    .run();

  await reconcileDepartmentRoleChange(
    env,
    db,
    leagueId,
    departmentKey,
    previousRoleId,
    discordRoleId,
  );

  const row = await db
    .prepare(
      `SELECT *
       FROM staff_departments
       WHERE league_id = ? AND department_key = ?`,
    )
    .bind(leagueId, departmentKey)
    .first();

  return jsonNoStore({
    status: "ok",
    department: publicDepartment(row),
  });
}

export async function assignLeagueStaff(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
  departmentKey,
) {
  const department = await db
    .prepare(
      `SELECT *
       FROM staff_departments
       WHERE league_id = ?
         AND department_key = ?
         AND status = 'active'`,
    )
    .bind(leagueId, departmentKey)
    .first();

  if (!department) return jsonError("department_not_found", 404);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const tmidNumber = Number(body.value?.tmidNumber);
  const position = String(body.value?.position ?? "")
    .trim()
    .toLowerCase();
  const is2ic = body.value?.is2ic === true;
  const temporary = body.value?.temporary === true;
  const endsAt =
    body.value?.endsAt == null ? null : Number(body.value.endsAt);
  const reason = textField(body.value?.reason, 500, false);

  if (!Number.isSafeInteger(tmidNumber) || tmidNumber < 1) {
    return jsonError("invalid_tmid", 400);
  }
  if (!["member", "lead", "head"].includes(position)) {
    return jsonError("invalid_staff_position", 400);
  }
  if (is2ic && position !== "lead") {
    return jsonError("second_in_command_must_be_lead", 400);
  }
  if (
    temporary &&
    (!Number.isSafeInteger(endsAt) ||
      endsAt <= Math.floor(Date.now() / 1000))
  ) {
    return jsonError("temporary_assignment_end_required", 400);
  }

  const player = await getPlayerIdentityByTmid(
    db,
    leagueId,
    tmidNumber,
  );
  if (!player) return jsonError("player_not_found", 404);

  const now = Math.floor(Date.now() / 1000);
  const assignmentId = crypto.randomUUID();

  try {
    await db
      .prepare(
        `INSERT INTO staff_assignments (
          assignment_id, league_id, tmid_number, department, position,
          is_2ic, scope_type, scope_key, is_temporary, starts_at, ends_at,
          status, granted_by_tmid_number, reviewed_by_tmid_number,
          reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'league', NULL, ?, ?, ?,
                  'active', ?, ?, ?, ?, ?)`,
      )
      .bind(
        assignmentId,
        leagueId,
        tmidNumber,
        departmentKey,
        position,
        is2ic ? 1 : 0,
        temporary ? 1 : 0,
        now,
        temporary ? endsAt : null,
        actorTmidNumber,
        actorTmidNumber,
        reason || null,
        now,
        now,
      )
      .run();
  } catch {
    return jsonError("staff_assignment_conflict", 409);
  }

  await syncStaffAssignmentRoles(
    env,
    db,
    leagueId,
    assignmentId,
    true,
  );

  const row = await db
    .prepare(
      `SELECT sa.*, p.tm_name, p.discord_name
       FROM staff_assignments sa
       INNER JOIN player_records p
         ON p.league_id = sa.league_id
        AND p.tmid_number = sa.tmid_number
       WHERE sa.assignment_id = ?`,
    )
    .bind(assignmentId)
    .first();

  return jsonNoStore(
    { status: "ok", assignment: publicAssignment(row) },
    201,
  );
}

export async function endLeagueStaffAssignment(
  env,
  db,
  leagueId,
  assignmentId,
) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE staff_assignments
       SET status = 'ended',
           ends_at = COALESCE(ends_at, ?),
           updated_at = ?
       WHERE league_id = ?
         AND assignment_id = ?
         AND status = 'active'`,
    )
    .bind(now, now, leagueId, assignmentId)
    .run();

  if (Number(result?.meta?.changes ?? 0) === 0) {
    return jsonError("staff_assignment_not_found", 404);
  }

  await syncStaffAssignmentRoles(
    env,
    db,
    leagueId,
    assignmentId,
    false,
  );

  return jsonNoStore({ status: "ok", assignmentId });
}

export async function grantLeagueAdmin(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const tmidNumber = Number(body.value?.tmidNumber);
  const reason = textField(body.value?.reason, 500, false);

  if (!Number.isSafeInteger(tmidNumber) || tmidNumber < 1) {
    return jsonError("invalid_tmid", 400);
  }

  const player = await getPlayerIdentityByTmid(
    db,
    leagueId,
    tmidNumber,
  );
  if (!player) return jsonError("player_not_found", 404);

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO league_admins (
        league_id, tmid_number, status, granted_by_tmid_number,
        reason, granted_at, revoked_at, revoked_by_tmid_number, updated_at
      ) VALUES (?, ?, 'active', ?, ?, ?, NULL, NULL, ?)
      ON CONFLICT(league_id, tmid_number) DO UPDATE SET
        status = 'active',
        granted_by_tmid_number = excluded.granted_by_tmid_number,
        reason = excluded.reason,
        granted_at = excluded.granted_at,
        revoked_at = NULL,
        revoked_by_tmid_number = NULL,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      tmidNumber,
      actorTmidNumber,
      reason || null,
      now,
      now,
    )
    .run();

  await syncLeagueAdminRole(
    env,
    db,
    leagueId,
    tmidNumber,
    true,
  );

  return jsonNoStore({
    status: "ok",
    tmid: `TM${tmidNumber}`,
  });
}

export async function revokeLeagueAdmin(
  env,
  db,
  leagueId,
  actorTmidNumber,
  targetTmidNumber,
) {
  const count = await activeAdminCount(db, leagueId);
  if (count <= 1) {
    return jsonError("cannot_revoke_last_league_admin", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE league_admins
       SET status = 'revoked',
           revoked_at = ?,
           revoked_by_tmid_number = ?,
           updated_at = ?
       WHERE league_id = ?
         AND tmid_number = ?
         AND status = 'active'`,
    )
    .bind(
      now,
      actorTmidNumber,
      now,
      leagueId,
      targetTmidNumber,
    )
    .run();

  if (Number(result?.meta?.changes ?? 0) === 0) {
    return jsonError("league_admin_not_found", 404);
  }

  await syncLeagueAdminRole(
    env,
    db,
    leagueId,
    targetTmidNumber,
    false,
  );

  return jsonNoStore({
    status: "ok",
    tmid: `TM${targetTmidNumber}`,
  });
}
