import {
  ACTIVE_LEAGUE_ID,
  mapsSnapshot,
  playersSnapshot,
  mapRecordsSnapshot,
  clubTagsSnapshot,
  prodWhitelistSnapshot,
} from "./league-data.js";
import { handleRuntimeArchivePost } from "./runtime-archive.js";
import {
  authorizeCapabilityRequest,
  handleCapabilitySessionRequest,
} from "./capability-sessions.js";
import { getOpsControlStoreState } from "./ops-control-store.js";

const SERVICE_NAME = "tm-league-api";
const PLAYER_IDENTITY_SCHEMA_VERSION = 2;

function jsonError(error, status = 500, extra = {}) {
  return Response.json(
    {
      status: "error",
      error,
      ...extra,
    },
    { status },
  );
}

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function protectedJsonError(error, status = 500, extra = {}) {
  return jsonNoStore(
    {
      status: "error",
      error,
      ...extra,
    },
    status,
  );
}

function hasValidPathEncoding(pathname) {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

function getCapabilityReadiness(env) {
  return {
    configured: Boolean(
      String(env?.TM_OPS_SESSION_ISSUER_TOKEN ?? "").trim() &&
        String(env?.TM_OPS_SESSION_SIGNING_SECRET ?? "").trim(),
    ),
    slidingTtlSeconds: 3600,
  };
}

function getMapFromSnapshot(mapUid) {
  const map = mapsSnapshot.maps?.[mapUid];

  if (!map) {
    return null;
  }

  return {
    mapId: map.mapId,
    mapUid,
    name: map.name,
    groups: map.groups ?? [],
  };
}

function getLeagueName(player) {
  return String(player?.leagueName ?? player?.mleName ?? "").trim();
}

function normalizePlayer(player, accountId = "") {
  if (!player) return null;

  const leagueName = getLeagueName(player);
  const mleName = String(player?.mleName ?? "").trim();

  return {
    ...player,
    accountId: String(player?.accountId ?? accountId),
    leagueName,
    ...(mleName ? { mleName } : {}),
  };
}

function getAllPlayers() {
  return Object.entries(playersSnapshot.players ?? {}).map(([accountId, player]) =>
    normalizePlayer(player, accountId),
  );
}

function getPlayerByAccountId(accountId) {
  return normalizePlayer(playersSnapshot.players?.[accountId] ?? null, accountId);
}

function getPlayerByDiscordId(discordId) {
  const normalizedDiscordId = String(discordId || "").trim();

  if (!normalizedDiscordId) {
    return null;
  }

  return (
    getAllPlayers().find(
      (player) => String(player?.discordId ?? "").trim() === normalizedDiscordId,
    ) ?? null
  );
}

function getPlayerByTmid(tmid) {
  const normalizedTmid = String(tmid || "").trim().toUpperCase();

  if (!normalizedTmid) {
    return null;
  }

  return (
    getAllPlayers().find(
      (player) => String(player?.tmid ?? "").trim().toUpperCase() === normalizedTmid,
    ) ?? null
  );
}

function getPlayerByLeagueName(leagueName) {
  const normalizedLeagueName = String(leagueName || "")
    .trim()
    .toLocaleLowerCase("en-US");

  if (!normalizedLeagueName) {
    return null;
  }

  return (
    getAllPlayers().find(
      (player) =>
        getLeagueName(player).toLocaleLowerCase("en-US") === normalizedLeagueName,
    ) ?? null
  );
}

function searchPlayers(query, limit = 25) {
  const normalizedQuery = String(query || "").trim().toLocaleLowerCase("en-US");
  const safeLimit = Math.max(1, Math.min(Number(limit) || 25, 25));

  const candidates = getAllPlayers()
    .map((player) => {
      const leagueName = getLeagueName(player);
      const mleName = String(player?.mleName ?? "").trim();
      const tmName = String(player?.tmName ?? "").trim();
      const leagueLower = leagueName.toLocaleLowerCase("en-US");
      const mleLower = mleName.toLocaleLowerCase("en-US");
      const tmLower = tmName.toLocaleLowerCase("en-US");

      let score = 4;
      if (!normalizedQuery) score = 3;
      else if (leagueLower === normalizedQuery) score = 0;
      else if (leagueLower.startsWith(normalizedQuery)) score = 1;
      else if (tmLower.startsWith(normalizedQuery)) score = 2;
      else if (
        leagueLower.includes(normalizedQuery) ||
        mleLower.includes(normalizedQuery) ||
        tmLower.includes(normalizedQuery)
      ) score = 3;
      else return null;

      return { player, score, leagueName, mleName, tmName };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score || a.leagueName.localeCompare(b.leagueName))
    .slice(0, safeLimit);

  return candidates.map(({ player, leagueName, mleName, tmName }) => ({
    tmid: String(player?.tmid ?? ""),
    leagueName,
    ...(mleName ? { mleName } : {}),
    tmName,
    team: String(player?.team ?? "FA"),
    division: String(player?.division ?? ""),
    rostered: Boolean(player?.rostered),
  }));
}

function getTeamsFromSnapshot() {
  return Object.keys(clubTagsSnapshot.teams ?? {}).sort((a, b) =>
    a.localeCompare(b),
  );
}

function getClubDisplayFromRoster(accountId) {
  const player = getPlayerByAccountId(accountId);

  const team =
    player?.rostered && player?.team && player.team !== "FA"
      ? player.team
      : "FA";

  const club =
    team === "FA"
      ? clubTagsSnapshot.defaultClub
      : clubTagsSnapshot.teams?.[team] ?? clubTagsSnapshot.defaultClub;

  return {
    team,
    clubTag: club?.normalizedTag ?? "",
    clubTagFormat: club?.tagFormat ?? "",
    clubId: club?.clubId ?? "",
  };
}

function getLeaderboardFromSnapshot(mapUid, mapId, division) {
  const normalizedDivision = String(division || "")
    .trim()
    .toUpperCase();

  const map = mapRecordsSnapshot.maps?.[mapId];

  if (!map) {
    return null;
  }

  const records = map.divisions?.[normalizedDivision];

  if (!Array.isArray(records) || records.length === 0) {
    return null;
  }

  return {
    mapUid,
    division: normalizedDivision,
    records: records.map((record) => {
      const player = getPlayerByAccountId(record.accountId);
      const salary = player?.salary;
      const leagueName = String(
        record?.leagueName ?? player?.leagueName ?? record?.mleName ?? "",
      ).trim();
      const mleName = String(record?.mleName ?? player?.mleName ?? "").trim();

      return {
        ...record,
        leagueName,
        ...(mleName ? { mleName } : {}),
        ...getClubDisplayFromRoster(record.accountId),
        ...(typeof salary === "number" ? { salary } : {}),
      };
    }),
  };
}

function getProdAccess(accountId) {
  const normalizedAccountId = String(accountId || "").trim();
  const member = prodWhitelistSnapshot.members?.[normalizedAccountId] ?? null;
  const authorized = member?.authorized === true;

  return {
    accountId: normalizedAccountId,
    authorized,
    advancedStats: authorized && member?.advancedStats === true,
    role: authorized ? String(member?.role ?? "prod") : "",
    authMode: "account_allowlist_v1",
    whitelistSchemaVersion: prodWhitelistSnapshot.schemaVersion ?? 1,
  };
}

function handleProdAccessLookup(parts) {
  if (
    parts.length !== 5 ||
    parts[0] !== "v1" ||
    parts[1] !== "prod" ||
    parts[2] !== "access" ||
    parts[3] !== "account"
  ) {
    return jsonError("not_found", 404);
  }

  const accountId = decodeURIComponent(parts[4]);
  if (!accountId) {
    return jsonError("account_id_required", 400);
  }

  return Response.json(getProdAccess(accountId));
}

async function handleProtectedProdGet(request, url, env) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (
    parts.length !== 7 ||
    parts[0] !== "v1" ||
    parts[1] !== "prod" ||
    parts[2] !== "advanced" ||
    parts[3] !== "maps" ||
    parts[5] !== "leaderboards"
  ) {
    return null;
  }

  const authorization = await authorizeCapabilityRequest(
    request,
    env,
    ACTIVE_LEAGUE_ID,
    "stats.advanced",
  );
  if (!authorization.ok) {
    return authorization.response;
  }

  const mapUid = decodeURIComponent(parts[4]);
  const division = decodeURIComponent(parts[6]);
  const map = getMapFromSnapshot(mapUid);
  if (!map) {
    return protectedJsonError("map_not_found", 404, { mapUid });
  }

  const leaderboard = getLeaderboardFromSnapshot(mapUid, map.mapId, division);
  if (!leaderboard) {
    return protectedJsonError("leaderboard_not_found", 404, { mapUid, division });
  }

  return jsonNoStore(leaderboard);
}

function handlePlayerLookup(parts) {
  if (parts.length !== 4) {
    return jsonError("not_found", 404);
  }

  const lookupType = parts[2];
  const lookupValue = decodeURIComponent(parts[3]);

  let player = null;
  let extra = {};

  if (lookupType === "account") {
    player = getPlayerByAccountId(lookupValue);
    extra = { accountId: lookupValue };
  } else if (lookupType === "discord") {
    player = getPlayerByDiscordId(lookupValue);
    extra = { discordId: lookupValue };
  } else if (lookupType === "tmid") {
    player = getPlayerByTmid(lookupValue);
    extra = { tmid: lookupValue };
  } else if (lookupType === "name") {
    player = getPlayerByLeagueName(lookupValue);
    // mleName remains in the error metadata during the compatibility window for
    // existing MLE callers that inspect lookup failures.
    extra = { leagueName: lookupValue, mleName: lookupValue };
  } else {
    return jsonError("not_found", 404);
  }

  if (!player) {
    return jsonError("player_not_found", 404, extra);
  }

  return Response.json(player);
}

function handleMapLookup(parts) {
  if (parts.length < 3) {
    return jsonError("not_found", 404);
  }

  const mapUid = decodeURIComponent(parts[2]);
  const map = getMapFromSnapshot(mapUid);

  if (!map) {
    return jsonError("map_not_found", 404, { mapUid });
  }

  if (parts.length === 5 && parts[3] === "leaderboards") {
    const division = decodeURIComponent(parts[4]);
    const leaderboard = getLeaderboardFromSnapshot(mapUid, map.mapId, division);

    if (!leaderboard) {
      return jsonError("leaderboard_not_found", 404, { mapUid, division });
    }

    return Response.json(leaderboard);
  }

  if (parts.length === 3) {
    return Response.json(map);
  }

  return jsonError("not_found", 404);
}

function handleV1Get(url, env) {
  const parts = url.pathname.split("/").filter(Boolean);

  if (url.pathname === "/v1/health") {
    return Response.json({
      status: "ok",
      service: SERVICE_NAME,
      apiVersion: "v1",
      leagueId: ACTIVE_LEAGUE_ID,
      playerSchemaVersion: playersSnapshot.schemaVersion ?? null,
      playerIdentitySchemaVersion: PLAYER_IDENTITY_SCHEMA_VERSION,
      prodWhitelistSchemaVersion: prodWhitelistSnapshot.schemaVersion ?? null,
      source: playersSnapshot.source ?? "repository-snapshots",
      readiness: {
        capabilitySessions: getCapabilityReadiness(env),
        opsControlPersistence: getOpsControlStoreState(env),
      },
    });
  }

  if (url.pathname === "/v1/teams") {
    return Response.json({ teams: getTeamsFromSnapshot() });
  }

  if (url.pathname === "/v1/players/search") {
    return Response.json({
      players: searchPlayers(url.searchParams.get("q"), url.searchParams.get("limit")),
    });
  }

  if (parts[0] === "v1" && parts[1] === "prod") {
    return handleProdAccessLookup(parts);
  }

  if (parts[0] === "v1" && parts[1] === "players") {
    return handlePlayerLookup(parts);
  }

  if (parts[0] === "v1" && parts[1] === "maps") {
    return handleMapLookup(parts);
  }

  return null;
}

function handleLegacyGet(url) {
  if (url.pathname === "/health") {
    return Response.json({
      status: "ok",
      service: SERVICE_NAME,
      source: "tm-data-master-lo",
      legacyRoute: true,
    });
  }

  if (url.pathname === "/teams") {
    return Response.json({ teams: getTeamsFromSnapshot() });
  }

  if (url.pathname.startsWith("/players/")) {
    const accountId = decodeURIComponent(url.pathname.slice("/players/".length));
    const player = getPlayerByAccountId(accountId);

    if (!player) {
      return jsonError("player_not_found", 404, { accountId });
    }

    return Response.json(player);
  }

  if (url.pathname.startsWith("/maps/")) {
    const parts = url.pathname.split("/").filter(Boolean);
    const mapUid = parts.length >= 2 ? decodeURIComponent(parts[1]) : "";
    const map = getMapFromSnapshot(mapUid);

    if (!map) {
      return jsonError("map_not_found", 404, { mapUid });
    }

    if (parts.length === 4 && parts[2] === "leaderboards") {
      const division = decodeURIComponent(parts[3]);
      const leaderboard = getLeaderboardFromSnapshot(mapUid, map.mapId, division);

      if (!leaderboard) {
        return jsonError("leaderboard_not_found", 404, { mapUid, division });
      }

      return Response.json(leaderboard);
    }

    if (parts.length === 2) {
      return Response.json(map);
    }
  }

  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (!hasValidPathEncoding(url.pathname)) {
        return jsonError("invalid_path_encoding", 400);
      }

      const capabilityResponse = await handleCapabilitySessionRequest(
        request,
        url,
        env,
        ACTIVE_LEAGUE_ID,
      );
      if (capabilityResponse) {
        return capabilityResponse;
      }

      if (request.method === "GET") {
        const protectedProdResponse = await handleProtectedProdGet(request, url, env);
        if (protectedProdResponse) {
          return protectedProdResponse;
        }

        const v1Response = handleV1Get(url, env);
        if (v1Response) {
          return v1Response;
        }

        const legacyResponse = handleLegacyGet(url);
        if (legacyResponse) {
          return legacyResponse;
        }

        return jsonError("not_found", 404);
      }

      if (request.method === "POST") {
        const runtimeResponse = await handleRuntimeArchivePost(request, url, env);
        return runtimeResponse ?? jsonError("not_found", 404);
      }

      return jsonError("method_not_allowed", 405);
    } catch (error) {
      console.error("TM League API error", error);
      return jsonError("internal_error", 500);
    }
  },
};
