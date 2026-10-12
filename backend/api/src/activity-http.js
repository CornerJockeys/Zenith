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

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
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
    tmidNumber: Number.isSafeInteger(tmidNumber) ? tmidNumber : null,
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

async function getSeasonRegistration(db, leagueId, seasonId, tmidNumber) {
  if (!seasonId || !Number.isSafeInteger(tmidNumber)) return null;

  const row = await db
    .prepare(
      `SELECT status, registered_at, withdrawn_at, updated_at
       FROM season_registrations
       WHERE league_id = ? AND season_id = ? AND tmid_number = ?`,
    )
    .bind(leagueId, seasonId, tmidNumber)
    .first();

  if (!row) return null;

  return {
    status: String(row.status),
    registeredAt: Number(row.registered_at),
    withdrawnAt: row.withdrawn_at == null ? null : Number(row.withdrawn_at),
    updatedAt: Number(row.updated_at),
  };
}

function registrationWindowState(season, now) {
  if (!season) return "no_active_season";
  if (season.registrationOpensAt != null && now < season.registrationOpensAt) {
    return "not_open";
  }
  if (season.registrationClosesAt != null && now > season.registrationClosesAt) {
    return "closed";
  }
  return "open";
}

async function appendAudit(db, {
  leagueId,
  eventType,
  actorDiscordUserId,
  request = null,
  result = null,
}) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at, actor_discord_user_id,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      eventType,
      now,
      actorDiscordUserId,
      "activity",
      request == null ? null : JSON.stringify(request),
      result == null ? null : JSON.stringify(result),
      now,
    )
    .run();
}

async function activityPrincipal(request, env) {
  const auth = await authenticateActivityRequest(request, env);
  if (!auth.ok) return auth;
  return auth;
}

async function getActivityContext(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, staffAssignments, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveStaffAssignments(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  const registration =
    activeSeason && player?.tmidNumber != null
      ? await getSeasonRegistration(
          db,
          leagueId,
          activeSeason.seasonId,
          player.tmidNumber,
        )
      : null;

  const normalizedDepartments = new Set(
    staffAssignments.map((assignment) => assignment.department.trim().toLowerCase()),
  );

  return jsonNoStore({
    guildId: auth.principal.guildId,
    userId: auth.principal.userId,
    displayName: auth.principal.displayName,
    player: player
      ? {
          tmid: player.tmid,
          tmName: player.tmName,
          displayName: player.displayName,
        }
      : null,
    activeSeason,
    registration,
    registrationWindow: registrationWindowState(
      activeSeason,
      Math.floor(Date.now() / 1000),
    ),
    staff: {
      assignments: staffAssignments,
      isStaff: staffAssignments.length > 0,
      isAdmin:
        normalizedDepartments.has("admin") ||
        normalizedDepartments.has("administration"),
    },
  });
}

async function getMyRegistration(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  const now = Math.floor(Date.now() / 1000);

  if (!activeSeason) {
    return jsonNoStore({
      activeSeason: null,
      registration: null,
      registrationWindow: "no_active_season",
    });
  }

  if (!player?.tmidNumber) {
    return jsonNoStore({
      activeSeason,
      registration: null,
      registrationWindow: registrationWindowState(activeSeason, now),
      playerRegistered: false,
    });
  }

  return jsonNoStore({
    activeSeason,
    registration: await getSeasonRegistration(
      db,
      leagueId,
      activeSeason.seasonId,
      player.tmidNumber,
    ),
    registrationWindow: registrationWindowState(activeSeason, now),
    playerRegistered: true,
  });
}

async function registerForActiveSeason(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  if (!player?.tmidNumber) {
    return jsonError("player_registration_required", 409);
  }
  if (!activeSeason) {
    return jsonError("no_active_season", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  const window = registrationWindowState(activeSeason, now);
  if (window !== "open") {
    return jsonError(`registration_${window}`, 409, { registrationWindow: window });
  }

  await db
    .prepare(
      `INSERT INTO season_registrations (
        league_id, season_id, tmid_number, status,
        registered_at, withdrawn_at, updated_at
      ) VALUES (?, ?, ?, 'active', ?, NULL, ?)
      ON CONFLICT(league_id, season_id, tmid_number) DO UPDATE SET
        status = 'active',
        registered_at = excluded.registered_at,
        withdrawn_at = NULL,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      activeSeason.seasonId,
      player.tmidNumber,
      now,
      now,
    )
    .run();

  const registration = await getSeasonRegistration(
    db,
    leagueId,
    activeSeason.seasonId,
    player.tmidNumber,
  );

  await appendAudit(db, {
    leagueId,
    eventType: "season.registration.activated",
    actorDiscordUserId: auth.principal.userId,
    request: { seasonId: activeSeason.seasonId, tmid: player.tmid },
    result: { status: "active" },
  });

  return jsonNoStore({ status: "ok", activeSeason, registration });
}

async function withdrawFromActiveSeason(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  if (!player?.tmidNumber) {
    return jsonError("player_registration_required", 409);
  }
  if (!activeSeason) {
    return jsonError("no_active_season", 409);
  }

  const existing = await getSeasonRegistration(
    db,
    leagueId,
    activeSeason.seasonId,
    player.tmidNumber,
  );
  if (!existing || existing.status !== "active") {
    return jsonNoStore({
      status: "ok",
      activeSeason,
      registration: existing,
      changed: false,
    });
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE season_registrations
       SET status = 'withdrawn', withdrawn_at = ?, updated_at = ?
       WHERE league_id = ? AND season_id = ? AND tmid_number = ?`,
    )
    .bind(
      now,
      now,
      leagueId,
      activeSeason.seasonId,
      player.tmidNumber,
    )
    .run();

  const registration = await getSeasonRegistration(
    db,
    leagueId,
    activeSeason.seasonId,
    player.tmidNumber,
  );

  await appendAudit(db, {
    leagueId,
    eventType: "season.registration.withdrawn",
    actorDiscordUserId: auth.principal.userId,
    request: { seasonId: activeSeason.seasonId, tmid: player.tmid },
    result: { status: "withdrawn" },
  });

  return jsonNoStore({
    status: "ok",
    activeSeason,
    registration,
    changed: true,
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

  if (url.pathname === "/api/activity/registration") {
    if (request.method === "GET") {
      return getMyRegistration(request, env, leagueId);
    }
    if (request.method === "PUT") {
      return registerForActiveSeason(request, env, leagueId);
    }
    if (request.method === "DELETE") {
      return withdrawFromActiveSeason(request, env, leagueId);
    }
    return methodNotAllowed();
  }

  return jsonError("activity_route_not_found", 404);
}
