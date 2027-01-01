import {carrySeasonRegistrations} from "./season-registration-carry-forward.js";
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

function textField(value, { required = false, max = 160 } = {}) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) return null;
  if (normalized.length > max) return null;
  return normalized;
}

function safeKey(value, max = 96) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length > max) return null;
  return /^[A-Za-z0-9._:-]+$/.test(normalized) ? normalized : null;
}

async function appendAudit(
  db,
  { leagueId, eventType, actorTmidNumber, request = null, result = null },
) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at, actor_tmid_number,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      eventType,
      now,
      actorTmidNumber,
      "activity",
      request == null ? null : JSON.stringify(request),
      result == null ? null : JSON.stringify(result),
      now,
    )
    .run();
}

function publicSeason(row) {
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
    updatedAt: Number(row.updated_at),
  };
}

function publicMap(row) {
  return {
    mapId: String(row.map_id),
    mapUid: row.map_uid == null ? null : String(row.map_uid),
    name: String(row.name),
    status: String(row.status),
    updatedAt: Number(row.updated_at),
  };
}

async function getSeason(db, leagueId, seasonId) {
  return db
    .prepare(
      `SELECT *
       FROM seasons
       WHERE league_id = ? AND season_id = ?`,
    )
    .bind(leagueId, seasonId)
    .first();
}

async function getMap(db, leagueId, mapId) {
  return db
    .prepare(
      `SELECT *
       FROM league_maps
       WHERE league_id = ? AND map_id = ?`,
    )
    .bind(leagueId, mapId)
    .first();
}

export async function getAdminConfig(db, leagueId) {
  const [seasonsResult, mapsResult, seasonMapsResult] = await Promise.all([
    db
      .prepare(
        `SELECT *
         FROM seasons
         WHERE league_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(leagueId)
      .all(),
    db
      .prepare(
        `SELECT *
         FROM league_maps
         WHERE league_id = ?
         ORDER BY name ASC`,
      )
      .bind(leagueId)
      .all(),
    db
      .prepare(
        `SELECT sm.season_id, sm.map_id, sm.round_key, sm.slot_order, sm.status,
                lm.map_uid, lm.name
         FROM season_maps sm
         INNER JOIN league_maps lm
           ON lm.league_id = sm.league_id AND lm.map_id = sm.map_id
         WHERE sm.league_id = ?
         ORDER BY sm.season_id, sm.round_key, sm.slot_order, lm.name`,
      )
      .bind(leagueId)
      .all(),
  ]);

  return jsonNoStore({
    seasons: (seasonsResult?.results ?? []).map(publicSeason),
    maps: (mapsResult?.results ?? []).map(publicMap),
    seasonMaps: (seasonMapsResult?.results ?? []).map((row) => ({
      seasonId: String(row.season_id),
      mapId: String(row.map_id),
      mapUid: row.map_uid == null ? null : String(row.map_uid),
      name: String(row.name),
      roundKey: String(row.round_key ?? ""),
      slotOrder: Number(row.slot_order),
      status: String(row.status),
    })),
  });
}

export async function createSeason(
  request,
  db,
  leagueId,
  actorTmidNumber,
) {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const seasonId = safeKey(parsed.value?.seasonId, 64);
  const name = textField(parsed.value?.name, { required: true, max: 100 });
  if (!seasonId) return jsonError("invalid_season_id", 400);
  if (!name) return jsonError("invalid_season_name", 400);

  const now = Math.floor(Date.now() / 1000);
  const existing = await getSeason(db, leagueId, seasonId);
  if (existing) {
    return jsonError("season_already_exists", 409, {
      season: publicSeason(existing),
    });
  }

  const creation = await db.batch([
    db.prepare(
      `INSERT INTO seasons (
        league_id, season_id, name, status,
        created_by_tmid_number, created_at, updated_at
      ) VALUES (?, ?, ?, 'planned', ?, ?, ?)`,
    ).bind(leagueId, seasonId, name, actorTmidNumber, now, now),
    carrySeasonRegistrations(db, leagueId, seasonId, now),
  ]);

  const season = await getSeason(db, leagueId, seasonId);

  await appendAudit(db, {
    leagueId,
    eventType: "admin.season.created",
    actorTmidNumber,
    request: { seasonId, name },
    result: { ...publicSeason(season), carriedRegistrations: Number(creation[1]?.meta?.changes ?? 0) },
  });

  return jsonNoStore({ status: "ok", season: publicSeason(season) }, 201);
}

export async function activateSeason(
  db,
  leagueId,
  actorTmidNumber,
  seasonId,
) {
  const target = await getSeason(db, leagueId, seasonId);
  if (!target) return jsonError("season_not_found", 404);

  const now = Math.floor(Date.now() / 1000);
  const activation = await db.batch([
    carrySeasonRegistrations(db, leagueId, seasonId, now),
    db
      .prepare(
        `UPDATE seasons
         SET status = 'closed', updated_at = ?
         WHERE league_id = ? AND status = 'active' AND season_id <> ?`,
      )
      .bind(now, leagueId, seasonId),
    db
      .prepare(
        `UPDATE seasons
         SET status = 'active', updated_at = ?
         WHERE league_id = ? AND season_id = ?`,
      )
      .bind(now, leagueId, seasonId),
  ]);

  const season = await getSeason(db, leagueId, seasonId);

  await appendAudit(db, {
    leagueId,
    eventType: "admin.season.activated",
    actorTmidNumber,
    request: {
      seasonId,
      previousStatus: String(target.status),
    },
    result: { ...publicSeason(season), carriedRegistrations: Number(activation[0]?.meta?.changes ?? 0) },
  });

  return jsonNoStore({ status: "ok", season: publicSeason(season) });
}

export async function setSeasonRegistrationWindow(
  request,
  db,
  leagueId,
  actorTmidNumber,
  seasonId,
) {
  const target = await getSeason(db, leagueId, seasonId);
  if (!target) return jsonError("season_not_found", 404);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const opensAt =
    parsed.value?.opensAt == null ? null : Number(parsed.value.opensAt);
  const closesAt =
    parsed.value?.closesAt == null ? null : Number(parsed.value.closesAt);

  if (
    (opensAt != null && !Number.isSafeInteger(opensAt)) ||
    (closesAt != null && !Number.isSafeInteger(closesAt))
  ) {
    return jsonError("invalid_registration_window", 400);
  }
  if (opensAt != null && closesAt != null && closesAt < opensAt) {
    return jsonError("registration_window_out_of_order", 400);
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE seasons
       SET registration_opens_at = ?,
           registration_closes_at = ?,
           updated_at = ?
       WHERE league_id = ? AND season_id = ?`,
    )
    .bind(opensAt, closesAt, now, leagueId, seasonId)
    .run();

  const season = await getSeason(db, leagueId, seasonId);

  await appendAudit(db, {
    leagueId,
    eventType: "admin.season.registration_window_changed",
    actorTmidNumber,
    request: { seasonId, opensAt, closesAt },
    result: publicSeason(season),
  });

  return jsonNoStore({ status: "ok", season: publicSeason(season) });
}

export async function upsertMap(
  request,
  db,
  leagueId,
  actorTmidNumber,
) {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const mapUid = safeKey(parsed.value?.mapUid, 128);
  const name = textField(parsed.value?.name, { required: true, max: 120 });
  if (!mapUid) return jsonError("invalid_map_uid", 400);
  if (!name) return jsonError("invalid_map_name", 400);

  const mapId = mapUid;
  const now = Math.floor(Date.now() / 1000);

  await db
    .prepare(
      `INSERT INTO league_maps (
        league_id, map_id, map_uid, name, status,
        created_by_tmid_number, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(league_id, map_id) DO UPDATE SET
        map_uid = excluded.map_uid,
        name = excluded.name,
        status = 'active',
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      mapId,
      mapUid,
      name,
      actorTmidNumber,
      now,
      now,
    )
    .run();

  const map = await getMap(db, leagueId, mapId);

  await appendAudit(db, {
    leagueId,
    eventType: "admin.map.upserted",
    actorTmidNumber,
    request: { mapUid, name },
    result: publicMap(map),
  });

  return jsonNoStore({ status: "ok", map: publicMap(map) });
}

export async function setSeasonMap(
  request,
  db,
  leagueId,
  actorTmidNumber,
  seasonId,
  mapId,
) {
  const [season, map] = await Promise.all([
    getSeason(db, leagueId, seasonId),
    getMap(db, leagueId, mapId),
  ]);
  if (!season) return jsonError("season_not_found", 404);
  if (!map) return jsonError("map_not_found", 404);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const roundKey =
    parsed.value?.roundKey == null
      ? ""
      : textField(parsed.value.roundKey, { required: false, max: 80 });
  const slotOrder = Number(parsed.value?.slotOrder ?? 0);
  if (roundKey == null) return jsonError("invalid_round_key", 400);
  if (!Number.isSafeInteger(slotOrder) || slotOrder < 0 || slotOrder > 999) {
    return jsonError("invalid_slot_order", 400);
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO season_maps (
        league_id, season_id, map_id, round_key, slot_order, status,
        assigned_by_tmid_number, assigned_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(league_id, season_id, map_id, round_key) DO UPDATE SET
        slot_order = excluded.slot_order,
        status = 'active',
        assigned_by_tmid_number = excluded.assigned_by_tmid_number,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      seasonId,
      mapId,
      roundKey,
      slotOrder,
      actorTmidNumber,
      now,
      now,
    )
    .run();

  await appendAudit(db, {
    leagueId,
    eventType: "admin.season_map.assigned",
    actorTmidNumber,
    request: { seasonId, mapId, roundKey, slotOrder },
    result: { status: "active" },
  });

  return jsonNoStore({
    status: "ok",
    assignment: { seasonId, mapId, roundKey, slotOrder, status: "active" },
  });
}

export async function removeSeasonMap(
  db,
  leagueId,
  actorTmidNumber,
  seasonId,
  mapId,
  roundKey,
) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE season_maps
       SET status = 'removed', updated_at = ?
       WHERE league_id = ?
         AND season_id = ?
         AND map_id = ?
         AND round_key = ?`,
    )
    .bind(now, leagueId, seasonId, mapId, roundKey)
    .run();

  if (Number(result?.meta?.changes ?? 0) === 0) {
    return jsonError("season_map_not_found", 404);
  }

  await appendAudit(db, {
    leagueId,
    eventType: "admin.season_map.removed",
    actorTmidNumber,
    request: { seasonId, mapId, roundKey },
    result: { status: "removed" },
  });

  return jsonNoStore({ status: "ok" });
}
