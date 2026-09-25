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
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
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

async function reserveTmidNumber(db, leagueId) {
  await db
    .prepare(
      `INSERT INTO player_tmid_sequences (league_id, next_tmid_number)
       VALUES (?, 1)
       ON CONFLICT(league_id) DO NOTHING`,
    )
    .bind(leagueId)
    .run();

  const row = await db
    .prepare(
      `UPDATE player_tmid_sequences
       SET next_tmid_number = next_tmid_number + 1
       WHERE league_id = ?
       RETURNING next_tmid_number - 1 AS tmid_number`,
    )
    .bind(leagueId)
    .first();

  const value = Number(row?.tmid_number);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("Unable to reserve TMID");
  }
  return value;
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

async function registerPlayer(request, env, leagueId, actorDiscordId, fetchImpl = fetch) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const discordId = normalizeDiscordId(body.value?.discordId);
  const discordName = normalizeDiscordName(body.value?.discordName);
  if (!discordId) return jsonError("invalid_discord_id", 400);
  if (!discordName) return jsonError("invalid_discord_name", 400);

  const tmio = await resolveTmioProfile(body.value?.tmioLink, fetchImpl, env);
  if (!tmio.ok) return jsonError(tmio.error, tmio.status ?? 400);

  const db = requireDb(env);
  const existingDiscord = await getPlayerByDiscord(db, leagueId, discordId);
  const existingAccount = await getPlayerByAccount(db, leagueId, tmio.profile.accountId);

  if (existingDiscord || existingAccount) {
    if (
      existingDiscord &&
      existingAccount &&
      Number(existingDiscord.tmid_number) === Number(existingAccount.tmid_number)
    ) {
      const now = Math.floor(Date.now() / 1000);
      await db
        .prepare(
          `UPDATE player_records
           SET discord_name = ?, tm_name = ?, tmio_url = ?, updated_at = ?
           WHERE league_id = ? AND tmid_number = ?`,
        )
        .bind(
          discordName,
          tmio.profile.tmName,
          tmio.profile.tmioLink,
          now,
          leagueId,
          existingDiscord.tmid_number,
        )
        .run();

      const refreshed = await getPlayerByTmid(db, leagueId, Number(existingDiscord.tmid_number));
      return jsonNoStore({ status: "ok", created: false, player: publicPlayer(refreshed) });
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

  const tmidNumber = await reserveTmidNumber(db, leagueId);
  const now = Math.floor(Date.now() / 1000);

  try {
    await db
      .prepare(
        `INSERT INTO player_records (
          league_id, tmid_number, discord_user_id, discord_name,
          tm_name, tmio_url, tm_account_id, created_by_discord_user_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        now,
        now,
      )
      .run();
  } catch (error) {
    console.error("player registration insert failed", {
      leagueId,
      discordId,
      accountId: tmio.profile.accountId,
      message: error instanceof Error ? error.message : String(error),
    });
    return jsonError("player_registration_conflict", 409);
  }

  const inserted = await getPlayerByTmid(db, leagueId, tmidNumber);
  return jsonNoStore({ status: "ok", created: true, player: publicPlayer(inserted) }, 201);
}

async function unregisterPlayerByTmid(env, leagueId, tmidNumber) {
  const db = requireDb(env);
  const existing = await getPlayerByTmid(db, leagueId, tmidNumber);
  if (!existing) return jsonError("player_not_found", 404);

  await db
    .prepare(
      `DELETE FROM player_records
       WHERE league_id = ? AND tmid_number = ?`,
    )
    .bind(leagueId, tmidNumber)
    .run();

  return jsonNoStore({
    status: "ok",
    deleted: true,
    player: publicPlayer(existing),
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

  return (result?.results ?? []).map(publicPlayer);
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
  return jsonNoStore(publicPlayer(row));
}
