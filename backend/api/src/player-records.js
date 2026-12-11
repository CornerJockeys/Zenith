import { syncLeagueMemberRole } from "./discord-role-sync.js";

const TMIO_BASE_URL = "https://trackmania.io";
const MAX_REGISTRATION_BODY_BYTES = 16 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function normalizeDiscordId(value) {
  const id = String(value ?? "").trim();
  return /^\d{5,32}$/.test(id) ? id : "";
}

function normalizeDiscordName(value) {
  const name = String(value ?? "").trim();
  return name.length >= 1 && name.length <= 100 ? name : "";
}

export function normalizeNextTmidNumber(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

export function parseTmioPlayerLink(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "trackmania.io" && host !== "www.trackmania.io") return null;

  const candidates = [url.pathname, url.hash.replace(/^#/, "")];
  let accountId = "";
  for (const candidate of candidates) {
    const match = candidate.match(/(?:^|\/)player\/([0-9a-f-]{36})(?:\/|$)/i);
    if (match && UUID_PATTERN.test(match[1])) {
      accountId = match[1].toLowerCase();
      break;
    }
  }

  if (!accountId) return null;

  return {
    accountId,
    canonicalUrl: `${TMIO_BASE_URL}/#/player/${accountId}`,
  };
}

export async function resolveTmioProfile(tmioLink, fetchImpl = fetch, env = {}) {
  const parsed = parseTmioPlayerLink(tmioLink);
  if (!parsed) {
    return { ok: false, error: "invalid_tmio_link" };
  }

  const userAgent =
    String(env?.TMIO_USER_AGENT ?? "").trim() ||
    "Zenith Trackmania League/player-registration";

  let response;
  try {
    response = await fetchImpl(`${TMIO_BASE_URL}/api/player/${parsed.accountId}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": userAgent,
      },
    });
  } catch {
    return { ok: false, error: "tmio_unavailable", status: 502 };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: response.status === 404 ? "tmio_player_not_found" : "tmio_unavailable",
      status: response.status === 404 ? 404 : 502,
    };
  }

  let profile;
  try {
    profile = await response.json();
  } catch {
    return { ok: false, error: "tmio_invalid_response", status: 502 };
  }

  const accountId = String(profile?.accountid ?? "").trim().toLowerCase();
  const tmName = String(profile?.displayname ?? "").trim();

  if (!UUID_PATTERN.test(accountId) || accountId !== parsed.accountId || !tmName) {
    return { ok: false, error: "tmio_invalid_response", status: 502 };
  }

  return {
    ok: true,
    profile: {
      accountId,
      tmName,
      tmioLink: parsed.canonicalUrl,
    },
  };
}

function safePlayer(row) {
  if (!row) return null;
  const tmidNumber = Number(row.tmid_number);
  return {
    tmid: `TM${tmidNumber}`,
    tmidNumber,
    tmName: String(row.tm_name),
    membershipStatus: String(row.membership_status ?? "inactive"),
  };
}

function publicPlayer(row) {
  if (!row) return null;
  const tmidNumber = Number(row.tmid_number);
  return {
    tmid: `TM${tmidNumber}`,
    tmidNumber,
    discordName: String(row.discord_name),
    discordId: String(row.discord_user_id),
    tmName: String(row.tm_name),
    tmioLink: String(row.tmio_url),
    accountId: String(row.tm_account_id),
    tmAccountId: String(row.tm_account_id),
    membershipStatus: String(row.membership_status ?? "active"),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function hasServiceReadAccess(request, env) {
  const expected = String(env?.ZENITH_BOT_SERVICE_TOKEN ?? "").trim();
  if (!expected) return false;

  const authorization = String(
    request.headers.get("Authorization") ?? "",
  );
  if (!authorization.startsWith("Bearer ")) return false;

  const supplied = authorization.slice("Bearer ".length).trim();
  if (supplied.length !== expected.length) return false;

  let difference = 0;
  for (let index = 0; index < supplied.length; index += 1) {
    difference |=
      supplied.charCodeAt(index) ^
      expected.charCodeAt(index);
  }
  return difference === 0;
}

function parseTmid(value) {
  const match = String(value ?? "").trim().toUpperCase().match(/^TM([1-9]\d*)$/);
  return match ? Number(match[1]) : null;
}

async function getPlayerByDiscord(db, leagueId, discordId) {
  return db
    .prepare(
      `SELECT * FROM player_records
       WHERE league_id = ? AND discord_user_id = ?`,
    )
    .bind(leagueId, discordId)
    .first();
}

async function getPlayerByAccount(db, leagueId, accountId) {
  return db
    .prepare(
      `SELECT * FROM player_records
       WHERE league_id = ? AND tm_account_id = ?`,
    )
    .bind(leagueId, accountId)
    .first();
}

async function getPlayerByTmid(db, leagueId, tmidNumber) {
  return db
    .prepare(
      `SELECT * FROM player_records
       WHERE league_id = ? AND tmid_number = ?`,
    )
    .bind(leagueId, tmidNumber)
    .first();
}

async function ensureTmidSequence(db, leagueId) {
  await db
    .prepare(
      `INSERT INTO player_tmid_sequences (league_id, next_tmid_number)
       VALUES (?, 1)
       ON CONFLICT(league_id) DO NOTHING`,
    )
    .bind(leagueId)
    .run();
}

async function readNextTmidNumber(db, leagueId) {
  await ensureTmidSequence(db, leagueId);
  const row = await db
    .prepare(
      `SELECT next_tmid_number
       FROM player_tmid_sequences
       WHERE league_id = ?`,
    )
    .bind(leagueId)
    .first();
  const value = normalizeNextTmidNumber(row?.next_tmid_number);
  if (!value) throw new Error("Invalid TMID sequence state");
  return value;
}

async function reserveTmidNumber(db, leagueId) {
  await ensureTmidSequence(db, leagueId);

  const row = await db
    .prepare(
      `UPDATE player_tmid_sequences
       SET next_tmid_number = next_tmid_number + 1
       WHERE league_id = ?
       RETURNING next_tmid_number - 1 AS tmid_number`,
    )
    .bind(leagueId)
    .first();

  const value = normalizeNextTmidNumber(row?.tmid_number);
  if (!value) {
    throw new Error("Unable to reserve TMID");
  }
  return value;
}

async function advanceTmidSequencePast(db, leagueId, tmidNumber) {
  await ensureTmidSequence(db, leagueId);
  await db
    .prepare(
      `UPDATE player_tmid_sequences
       SET next_tmid_number = MAX(next_tmid_number, ?)
       WHERE league_id = ?`,
    )
    .bind(tmidNumber + 1, leagueId)
    .run();
}

async function releaseTailTmid(db, leagueId, tmidNumber) {
  const nextTmidNumber = await readNextTmidNumber(db, leagueId);
  if (nextTmidNumber !== tmidNumber + 1) return nextTmidNumber;

  const blocking = await db
    .prepare(
      `SELECT 1 AS present
       FROM player_records
       WHERE league_id = ? AND tmid_number >= ?
       LIMIT 1`,
    )
    .bind(leagueId, tmidNumber)
    .first();
  if (blocking) return nextTmidNumber;

  const updated = await db
    .prepare(
      `UPDATE player_tmid_sequences
       SET next_tmid_number = ?
       WHERE league_id = ? AND next_tmid_number = ?
       RETURNING next_tmid_number`,
    )
    .bind(tmidNumber, leagueId, nextTmidNumber)
    .first();

  return normalizeNextTmidNumber(updated?.next_tmid_number) ?? nextTmidNumber;
}

async function readHighestActiveTmidNumber(db, leagueId) {
  const row = await db
    .prepare(
      `SELECT MAX(tmid_number) AS highest_tmid_number
       FROM player_records
       WHERE league_id = ?`,
    )
    .bind(leagueId)
    .first();
  const value = Number(row?.highest_tmid_number ?? 0);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

async function setNextTmidNumber(request, env, leagueId) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const requested = normalizeNextTmidNumber(body.value?.nextTmidNumber);
  if (!requested) return jsonError("invalid_next_tmid", 400);

  const db = requireDb(env);
  const highestActive = await readHighestActiveTmidNumber(db, leagueId);
  const minimumNextTmidNumber = highestActive + 1;
  if (requested < minimumNextTmidNumber) {
    return jsonError("next_tmid_conflicts_with_active_players", 409, {
      minimumNextTmidNumber,
      highestActiveTmid: highestActive > 0 ? `TM${highestActive}` : null,
    });
  }

  await ensureTmidSequence(db, leagueId);
  await db
    .prepare(
      `UPDATE player_tmid_sequences
       SET next_tmid_number = ?
       WHERE league_id = ?`,
    )
    .bind(requested, leagueId)
    .run();

  return jsonNoStore({
    status: "ok",
    nextTmidNumber: requested,
    nextTmid: `TM${requested}`,
  });
}

async function readJsonBody(request) {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return { ok: false, response: jsonError("content_type_must_be_application_json", 415) };
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_REGISTRATION_BODY_BYTES) {
    return { ok: false, response: jsonError("request_too_large", 413) };
  }

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

export async function registerPlayer(
  request,
  env,
  leagueId,
  actorDiscordId,
  fetchImpl = fetch,
  { activateMembership = true, enforceAdmission = true } = {},
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const discordId = normalizeDiscordId(body.value?.discordId);
  const discordName = normalizeDiscordName(body.value?.discordName);
  const requestedTmidNumber =
    body.value?.tmidNumber == null
      ? null
      : normalizeNextTmidNumber(body.value.tmidNumber);
  if (!discordId) return jsonError("invalid_discord_id", 400);
  if (!discordName) return jsonError("invalid_discord_name", 400);
  if (body.value?.tmidNumber != null && !requestedTmidNumber) {
    return jsonError("invalid_tmid", 400);
  }

  const db = requireDb(env);
  // This bypass is only for the isolated /testing register service. It is
  // rejected in ordinary production registration even if a caller requests it.
  if (!enforceAdmission && env?.ZENITH_COMPETITION_ENVIRONMENT !== "testing") {
    return jsonError("admission_required", 403);
  }

  let admission = null;
  if (enforceAdmission) {
    admission = await db.prepare(
      `SELECT application_id, tm_account_id, accepted_tmid_number
       FROM applications
       WHERE league_id = ? AND discord_user_id = ? AND status = 'accepted'
       ORDER BY reviewed_at DESC, created_at DESC LIMIT 1`,
    ).bind(leagueId, discordId).first();
    if (!admission) return jsonError("admission_required", 403);
  }

  const tmio = await resolveTmioProfile(body.value?.tmioLink, fetchImpl, env);
  if (!tmio.ok) return jsonError(tmio.error, tmio.status ?? 400);
  if (admission &&
      String(admission.tm_account_id ?? "").toLowerCase() !== tmio.profile.accountId.toLowerCase()) {
    return jsonError("admission_account_mismatch", 409);
  }

  const recordRegisteredTmid = async (number) => {
    if (!admission) return;
    await db.prepare(
      `UPDATE applications
       SET accepted_tmid_number = ?, updated_at = ?
       WHERE application_id = ? AND league_id = ? AND status = 'accepted'
         AND tm_account_id = ? AND
             (accepted_tmid_number IS NULL OR accepted_tmid_number = ?)`,
    ).bind(number, Math.floor(Date.now() / 1000), admission.application_id,
      leagueId, admission.tm_account_id, number).run();
  };

  const existingDiscord = await getPlayerByDiscord(db, leagueId, discordId);
  const existingAccount = await getPlayerByAccount(db, leagueId, tmio.profile.accountId);

  if (admission?.accepted_tmid_number != null &&
      (Number(admission.accepted_tmid_number) !== Number(existingDiscord?.tmid_number) ||
       Number(admission.accepted_tmid_number) !== Number(existingAccount?.tmid_number))) {
    return jsonError("admission_identity_conflict", 409);
  }

  if (existingDiscord || existingAccount) {
    if (
      existingDiscord &&
      existingAccount &&
      Number(existingDiscord.tmid_number) === Number(existingAccount.tmid_number)
    ) {
      if (
        requestedTmidNumber &&
        requestedTmidNumber !== Number(existingDiscord.tmid_number)
      ) {
        return jsonError("player_tmid_mismatch", 409, {
          player: publicPlayer(existingDiscord),
        });
      }

      const now = Math.floor(Date.now() / 1000);
      await db
        .prepare(
          `UPDATE player_records
           SET discord_name = ?,
               tm_name = ?,
               tmio_url = ?,
               membership_status = CASE
                 WHEN ? = 1 THEN 'active'
                 ELSE membership_status
               END,
               updated_at = ?
           WHERE league_id = ? AND tmid_number = ?`,
        )
        .bind(
          discordName,
          tmio.profile.tmName,
          tmio.profile.tmioLink,
          activateMembership ? 1 : 0,
          now,
          leagueId,
          existingDiscord.tmid_number,
        )
        .run();

      if (activateMembership && env?.ZENITH_COMPETITION_ENVIRONMENT !== "testing") {
        await syncLeagueMemberRole(
          env,
          db,
          leagueId,
          Number(existingDiscord.tmid_number),
          true,
        );
      }

      const refreshed = await getPlayerByTmid(
        db,
        leagueId,
        Number(existingDiscord.tmid_number),
      );
      await recordRegisteredTmid(Number(existingDiscord.tmid_number));
      return jsonNoStore({
        status: "ok",
        created: false,
        player: publicPlayer(refreshed),
      });
    }

    if (existingDiscord) {
      return jsonError("discord_already_registered", 409, {
        player: publicPlayer(existingDiscord),
      });
    }

    return jsonError("tm_account_already_registered", 409, {
      player: publicPlayer(existingAccount),
    });
  }

  if (requestedTmidNumber) {
    const existingTmid = await getPlayerByTmid(db, leagueId, requestedTmidNumber);
    if (existingTmid) {
      return jsonError("tmid_already_registered", 409, {
        player: publicPlayer(existingTmid),
      });
    }
  }

  const tmidNumber = requestedTmidNumber ?? (await reserveTmidNumber(db, leagueId));
  const now = Math.floor(Date.now() / 1000);

  try {
    await db
      .prepare(
        `INSERT INTO player_records (
          league_id, tmid_number, discord_user_id, discord_name,
          tm_name, tmio_url, tm_account_id, created_by_discord_user_id,
          membership_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        leagueId,
        tmidNumber,
        discordId,
        discordName,
        tmio.profile.tmName,
        tmio.profile.tmioLink,
        tmio.profile.accountId,
        actorDiscordId,
        activateMembership ? "active" : "inactive",
        now,
        now,
      )
      .run();
  } catch (error) {
    console.error("player registration insert failed", {
      leagueId,
      discordId,
      accountId: tmio.profile.accountId,
      tmidNumber,
      message: error instanceof Error ? error.message : String(error),
    });
    return jsonError("player_registration_conflict", 409);
  }

  if (requestedTmidNumber) {
    await advanceTmidSequencePast(db, leagueId, requestedTmidNumber);
  }

  if (activateMembership && env?.ZENITH_COMPETITION_ENVIRONMENT !== "testing") {
    await syncLeagueMemberRole(
      env,
      db,
      leagueId,
      tmidNumber,
      true,
    );
  }

  const inserted = await getPlayerByTmid(db, leagueId, tmidNumber);
  await recordRegisteredTmid(tmidNumber);
  return jsonNoStore(
    { status: "ok", created: true, player: publicPlayer(inserted) },
    201,
  );
}

async function unregisterPlayerByTmid(env, leagueId, tmidNumber) {
  const db = requireDb(env);
  const existing = await getPlayerByTmid(db, leagueId, tmidNumber);
  if (!existing) return jsonError("player_not_found", 404);

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE player_records
       SET membership_status = 'inactive',
           updated_at = ?
       WHERE league_id = ? AND tmid_number = ?`,
    )
    .bind(now, leagueId, tmidNumber)
    .run();

  await syncLeagueMemberRole(
    env,
    db,
    leagueId,
    tmidNumber,
    false,
  );

  const updated = await getPlayerByTmid(db, leagueId, tmidNumber);

  return jsonNoStore({
    status: "ok",
    deleted: false,
    deactivated: true,
    player: publicPlayer(updated),
    nextTmidNumber: await readNextTmidNumber(db, leagueId),
  });
}

async function searchPlayers(db, leagueId, query, limit) {
  const normalized = String(query ?? "").trim();
  const safeLimit = Math.max(1, Math.min(Number(limit) || 25, 25));
  const like = `%${normalized.replace(/[\\%_]/g, "\\$&")}%`;

  const result = await db
    .prepare(
      `SELECT * FROM player_records
       WHERE league_id = ?
         AND (
           discord_name LIKE ? ESCAPE '\\'
           OR tm_name LIKE ? ESCAPE '\\'
           OR ('TM' || tmid_number) LIKE ? ESCAPE '\\'
         )
       ORDER BY tmid_number ASC
       LIMIT ?`,
    )
    .bind(leagueId, like, like, like.toUpperCase(), safeLimit)
    .all();

  return (result?.results ?? []).map(safePlayer);
}

export function getPlayerRecordStoreState(env) {
  return {
    configured: Boolean(env?.OPS_CONTROL_DB),
    source: "d1",
    table: "player_records",
  };
}

export async function handlePlayerRecordRequest(
  request,
  url,
  env,
  leagueId,
  authorizeMutation,
  fetchImpl = fetch,
) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "v1" || parts[1] !== "players") return null;

  if (request.method === "POST" && parts.length === 2) {
    const authorization = await authorizeMutation(request, env);
    if (!authorization.ok) return authorization.response;
    return registerPlayer(
      request,
      env,
      leagueId,
      authorization.actorDiscordId,
      fetchImpl,
    );
  }

  if (request.method === "PUT" && parts.length === 3 && parts[2] === "tmid-sequence") {
    const authorization = await authorizeMutation(request, env);
    if (!authorization.ok) return authorization.response;
    return setNextTmidNumber(request, env, leagueId);
  }

  if (request.method === "DELETE" && parts.length === 4 && parts[2] === "tmid") {
    const authorization = await authorizeMutation(request, env);
    if (!authorization.ok) return authorization.response;

    let lookupValue;
    try {
      lookupValue = decodeURIComponent(parts[3]);
    } catch {
      return jsonError("invalid_path_encoding", 400);
    }

    const tmidNumber = parseTmid(lookupValue);
    if (!tmidNumber) return jsonError("invalid_tmid", 400);
    return unregisterPlayerByTmid(env, leagueId, tmidNumber);
  }

  if (request.method !== "GET") return null;

  const db = requireDb(env);

  if (parts.length === 3 && parts[2] === "search") {
    const players = await searchPlayers(
      db,
      leagueId,
      url.searchParams.get("q"),
      url.searchParams.get("limit"),
    );
    return jsonNoStore({ players });
  }

  if (parts.length !== 4) return null;

  const lookupType = parts[2];
  const serviceRead = hasServiceReadAccess(request, env);

  if (
    (lookupType === "discord" || lookupType === "account") &&
    !serviceRead
  ) {
    return jsonError("service_access_required", 403);
  }

  let lookupValue;
  try {
    lookupValue = decodeURIComponent(parts[3]);
  } catch {
    return jsonError("invalid_path_encoding", 400);
  }
  let row = null;

  if (lookupType === "discord") {
    const discordId = normalizeDiscordId(lookupValue);
    if (!discordId) return jsonError("invalid_discord_id", 400);
    row = await getPlayerByDiscord(db, leagueId, discordId);
  } else if (lookupType === "account") {
    const accountId = String(lookupValue).trim().toLowerCase();
    if (!UUID_PATTERN.test(accountId)) return jsonError("invalid_tm_account_id", 400);
    row = await getPlayerByAccount(db, leagueId, accountId);
  } else if (lookupType === "tmid") {
    const tmidNumber = parseTmid(lookupValue);
    if (!tmidNumber) return jsonError("invalid_tmid", 400);
    row = await getPlayerByTmid(db, leagueId, tmidNumber);
  } else {
    return null;
  }

  if (!row) return null;
  return jsonNoStore(
    serviceRead ? publicPlayer(row) : safePlayer(row),
  );
}
