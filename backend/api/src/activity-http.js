import {
  authenticateActivityRequest,
  exchangeActivityCode,
} from "./activity-auth.js";

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500) {
  return jsonNoStore({ status: "error", error }, status);
}

function requireDb(env) {
  const db = env?.OPS_CONTROL_DB;
  if (!db) throw new Error("OPS_CONTROL_DB is required");
  return db;
}

function methodNotAllowed() {
  return jsonError("method_not_allowed", 405);
}

function publicPlayer(row) {
  if (!row) return null;
  const tmidNumber = Number(row.tmid_number);

  return {
    tmid: Number.isSafeInteger(tmidNumber) ? `TM${tmidNumber}` : null,
    tmName: String(row.tm_name ?? ""),
    displayName: String(row.tm_name ?? row.discord_name ?? ""),
  };
}

async function getPlayerForDiscord(db, leagueId, discordUserId) {
  return db
    .prepare(
      `SELECT tmid_number, discord_name, tm_name
       FROM player_records
       WHERE league_id = ? AND discord_user_id = ?`,
    )
    .bind(leagueId, discordUserId)
    .first();
}

async function getActiveStaffAssignments(db, leagueId, discordUserId) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `SELECT assignment_id, department, position, is_2ic, scope_type, scope_key,
              is_temporary, starts_at, ends_at
       FROM staff_assignments
       WHERE league_id = ?
         AND discord_user_id = ?
         AND status = 'active'
         AND starts_at <= ?
         AND (ends_at IS NULL OR ends_at > ?)
       ORDER BY department, position, starts_at`,
    )
    .bind(leagueId, discordUserId, now, now)
    .all();

  return (result?.results ?? []).map((row) => ({
    assignmentId: String(row.assignment_id),
    department: String(row.department),
    position: String(row.position),
    is2ic: Number(row.is_2ic) === 1,
    scopeType: String(row.scope_type),
    scopeKey: row.scope_key == null ? null : String(row.scope_key),
    temporary: Number(row.is_temporary) === 1,
    startsAt: Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
  }));
}

async function getActiveSeason(db, leagueId) {
  const row = await db
    .prepare(
      `SELECT season_id, name, status, starts_at, ends_at,
              registration_opens_at, registration_closes_at
       FROM seasons
       WHERE league_id = ? AND status = 'active'
       LIMIT 1`,
    )
    .bind(leagueId)
    .first();

  if (!row) return null;

  return {
    seasonId: String(row.season_id),
    name: String(row.name),
    status: String(row.status),
    startsAt: row.starts_at == null ? null : Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
    registrationOpensAt:
      row.registration_opens_at == null ? null : Number(row.registration_opens_at),
    registrationClosesAt:
      row.registration_closes_at == null ? null : Number(row.registration_closes_at),
  };
}

async function getActivityContext(request, env, leagueId) {
  const auth = await authenticateActivityRequest(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, staffAssignments, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveStaffAssignments(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const normalizedDepartments = new Set(
    staffAssignments.map((assignment) => assignment.department.trim().toLowerCase()),
  );

  return jsonNoStore({
    guildId: auth.principal.guildId,
    userId: auth.principal.userId,
    displayName: auth.principal.displayName,
    player: publicPlayer(playerRow),
    activeSeason,
    staff: {
      assignments: staffAssignments,
      isStaff: staffAssignments.length > 0,
      isAdmin:
        normalizedDepartments.has("admin") ||
        normalizedDepartments.has("administration"),
    },
  });
}

export async function handleActivityApi(request, url, env, leagueId) {
  if (url.pathname === "/api/activity/token") {
    return request.method === "POST"
      ? exchangeActivityCode(request, env)
      : methodNotAllowed();
  }

  if (url.pathname === "/api/activity/context") {
    return request.method === "GET"
      ? getActivityContext(request, env, leagueId)
      : methodNotAllowed();
  }

  return jsonError("activity_route_not_found", 404);
}
