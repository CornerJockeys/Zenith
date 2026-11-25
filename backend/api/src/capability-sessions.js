import { getPlayerIdentityByDiscord } from "./player-identity.js";

const SESSION_VERSION = 1;
const SESSION_PREFIX = "tmcap1";
const SESSION_TTL_SECONDS = 60 * 60;
const MAX_AUTH_BODY_BYTES = 16 * 1024;

export const CAPABILITY_SCOPES = new Set([
  "room.read",
  "room.plan",
  "room.review",
  "room.provision",
  "room.deactivate",
  "submission.read",
  "submission.upload",
  "submission.review",
  "submission.reparse",
  "match.read",
  "match.manage",
  "prod.control",
  "stats.advanced",
]);

const ACTIVITY_TYPES = new Set([
  "surface_viewed",
  "interaction",
  "authorized_live_context",
]);

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonResponse(
    {
      status: "error",
      error,
      ...extra,
    },
    status,
  );
}

function getBearerToken(request) {
  const authorization = request.headers.get("Authorization") ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

function normalizeSource(value) {
  const source = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9._-]{1,32}$/.test(source) ? source : "";
}

function normalizeDiscordUserId(value) {
  const discordUserId = String(value ?? "").trim();
  return /^\d{5,32}$/.test(discordUserId) ? discordUserId : "";
}

function normalizeTmAccountId(value) {
  const tmAccountId = String(value ?? "").trim();
  if (!tmAccountId) return "";
  return /^[A-Za-z0-9_-]{1,64}$/.test(tmAccountId) ? tmAccountId : "";
}

function normalizeScopes(value) {
  if (!Array.isArray(value)) return null;

  const scopes = [...new Set(value.map((scope) => String(scope ?? "").trim()))];
  if (scopes.length === 0 || scopes.some((scope) => !CAPABILITY_SCOPES.has(scope))) {
    return null;
  }

  return scopes.sort();
}

function encodeBase64UrlUtf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64UrlUtf8(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) {
    difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return difference === 0;
}

async function getSigningKey(env) {
  const secret = String(env?.TM_OPS_SESSION_SIGNING_SECRET ?? "").trim();
  if (!secret) return null;

  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signPayload(encodedPayload, env) {
  const key = await getSigningKey(env);
  if (!key) return null;

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${SESSION_PREFIX}.${encodedPayload}`),
  );
  return bytesToBase64Url(new Uint8Array(signature));
}

async function mintCapability(claims, env) {
  const encodedPayload = encodeBase64UrlUtf8(JSON.stringify(claims));
  const signature = await signPayload(encodedPayload, env);
  if (!signature) return null;
  return `${SESSION_PREFIX}.${encodedPayload}.${signature}`;
}

async function verifyCapability(token, env) {
  const [prefix, encodedPayload, suppliedSignature, ...rest] = String(token ?? "").split(".");
  if (
    prefix !== SESSION_PREFIX ||
    !encodedPayload ||
    !suppliedSignature ||
    rest.length > 0
  ) {
    return { ok: false, error: "invalid_capability" };
  }

  const expectedSignature = await signPayload(encodedPayload, env);
  if (!expectedSignature) {
    return { ok: false, error: "capability_sessions_not_configured", status: 503 };
  }

  if (!constantTimeEqual(suppliedSignature, expectedSignature)) {
    return { ok: false, error: "invalid_capability" };
  }

  let claims;
  try {
    claims = JSON.parse(decodeBase64UrlUtf8(encodedPayload));
  } catch {
    return { ok: false, error: "invalid_capability" };
  }

  if (
    claims?.version !== SESSION_VERSION ||
    typeof claims?.sessionId !== "string" ||
    typeof claims?.leagueId !== "string" ||
    !normalizeDiscordUserId(claims?.actor?.discordUserId) ||
    (claims?.actor?.tmid != null && !/^TM[1-9]\d*$/.test(String(claims.actor.tmid))) ||
    (claims?.actor?.tmidNumber != null &&
      (!Number.isSafeInteger(Number(claims.actor.tmidNumber)) ||
        Number(claims.actor.tmidNumber) < 1)) ||
    !normalizeSource(claims?.source) ||
    !normalizeScopes(claims?.scopes) ||
    !Number.isFinite(claims?.issuedAt) ||
    !Number.isFinite(claims?.lastActivityAt) ||
    !Number.isFinite(claims?.expiresAt)
  ) {
    return { ok: false, error: "invalid_capability" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (claims.expiresAt <= now) {
    return { ok: false, error: "capability_expired", status: 401 };
  }

  if(claims.deviceId){
    if(!env?.OPS_CONTROL_DB)return {ok:false,error:"device_registry_unavailable",status:503};
    const device=await env.OPS_CONTROL_DB.prepare("SELECT 1 AS allowed FROM recorder_devices d JOIN player_records p ON p.league_id=d.league_id AND p.tmid_number=d.tmid_number WHERE d.league_id=? AND d.device_id=? AND d.discord_user_id=? AND d.tmid_number=? AND d.tm_account_id=? AND p.discord_user_id=d.discord_user_id AND p.tm_account_id=d.tm_account_id AND d.revoked_at IS NULL")
      .bind(claims.leagueId,claims.deviceId,claims.actor.discordUserId,claims.actor.tmidNumber,claims.actor.tmAccountId).first();
    if(!device)return {ok:false,error:"recorder_device_revoked",status:401};
  }
  return { ok: true, claims };
}

function publicSession(claims) {
  return {
    sessionId: claims.sessionId,
    leagueId: claims.leagueId,
    actor: {
      discordUserId: claims.actor.discordUserId,
      tmid: claims.actor.tmid ?? "",
      tmidNumber: claims.actor.tmidNumber ?? null,
      tmAccountId: claims.actor.tmAccountId ?? "",
    },
    source: claims.source,
    ...(claims.deviceId?{deviceId:claims.deviceId}:{}),
    scopes: claims.scopes,
    issuedAt: claims.issuedAt,
    lastActivityAt: claims.lastActivityAt,
    expiresAt: claims.expiresAt,
    slidingTtlSeconds: SESSION_TTL_SECONDS,
  };
}

function logSecurityEvent(event, claims, extra = {}) {
  console.info(
    "TM League API capability event",
    JSON.stringify({
      event,
      at: new Date().toISOString(),
      sessionId: claims.sessionId,
      leagueId: claims.leagueId,
      actor: {
        discordUserId: claims.actor.discordUserId,
        tmid: claims.actor.tmid ?? "",
        tmidNumber: claims.actor.tmidNumber ?? null,
        tmAccountId: claims.actor.tmAccountId ?? "",
      },
      source: claims.source,
      scopes: claims.scopes,
      ...extra,
    }),
  );
}

async function parseJsonBody(request) {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return { ok: false, response: jsonError("content_type_must_be_application_json", 415) };
  }

  const contentLength = Number(request.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_AUTH_BODY_BYTES) {
    return { ok: false, response: jsonError("request_too_large", 413) };
  }

  let text;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }

  if (new TextEncoder().encode(text).byteLength > MAX_AUTH_BODY_BYTES) {
    return { ok: false, response: jsonError("request_too_large", 413) };
  }

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

async function handleIssueSession(request, env, leagueId) {
  const issuerSecret = String(env?.TM_OPS_SESSION_ISSUER_TOKEN ?? "").trim();
  const signingSecret = String(env?.TM_OPS_SESSION_SIGNING_SECRET ?? "").trim();

  if (!issuerSecret || !signingSecret) {
    return jsonError("capability_sessions_not_configured", 503);
  }

  if (!constantTimeEqual(getBearerToken(request), issuerSecret)) {
    return jsonError("unauthorized", 401);
  }

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const discordUserId = normalizeDiscordUserId(body.value?.discordUserId);
  if (!discordUserId) return jsonError("invalid_discord_user_id", 400);

  const rawTmAccountId = String(body.value?.tmAccountId ?? "").trim();
  const tmAccountId = normalizeTmAccountId(rawTmAccountId);
  if (rawTmAccountId && !tmAccountId) return jsonError("invalid_tm_account_id", 400);

  let linkedIdentity = null;
  if (env?.OPS_CONTROL_DB && typeof env.OPS_CONTROL_DB.prepare === "function") {
    linkedIdentity = await getPlayerIdentityByDiscord(
      env.OPS_CONTROL_DB,
      leagueId,
      discordUserId,
    );

    if (
      linkedIdentity &&
      tmAccountId &&
      linkedIdentity.tmAccountId.toLowerCase() !== tmAccountId.toLowerCase()
    ) {
      return jsonError("tm_account_identity_mismatch", 409, {
        tmid: linkedIdentity.tmid,
      });
    }
  }

  const source = normalizeSource(body.value?.source);
  if (!source) return jsonError("invalid_session_source", 400);
  if (source === "recorder") return jsonError("recorder_pairing_required",403);

  const scopes = normalizeScopes(body.value?.scopes);
  if (!scopes) return jsonError("invalid_scopes", 400);

  const now = Math.floor(Date.now() / 1000);
  const claims = {
    version: SESSION_VERSION,
    sessionId: crypto.randomUUID(),
    leagueId,
    actor: {
      discordUserId,
      ...(linkedIdentity
        ? {
            tmid: linkedIdentity.tmid,
            tmidNumber: linkedIdentity.tmidNumber,
            tmAccountId: linkedIdentity.tmAccountId,
          }
        : tmAccountId
          ? { tmAccountId }
          : {}),
    },
    source,
    scopes,
    issuedAt: now,
    lastActivityAt: now,
    expiresAt: now + SESSION_TTL_SECONDS,
  };

  const capability = await mintCapability(claims, env);
  if (!capability) return jsonError("capability_sessions_not_configured", 503);

  logSecurityEvent("session.issued", claims);

  return jsonResponse({
    status: "ok",
    capability,
    session: publicSession(claims),
  });
}

async function handleGetSession(request, env, leagueId) {
  const verification = await verifyCapability(getBearerToken(request), env);
  if (!verification.ok) {
    return jsonError(verification.error, verification.status ?? 401);
  }

  if (verification.claims.leagueId !== leagueId) {
    return jsonError("capability_wrong_league", 403);
  }

  return jsonResponse({ status: "ok", session: publicSession(verification.claims) });
}

async function handleSessionActivity(request, env, leagueId) {
  const verification = await verifyCapability(getBearerToken(request), env);
  if (!verification.ok) {
    return jsonError(verification.error, verification.status ?? 401);
  }

  if (verification.claims.leagueId !== leagueId) {
    return jsonError("capability_wrong_league", 403);
  }
  if (verification.claims.deviceId || verification.claims.source === "recorder") {
    return jsonError("recorder_device_renewal_required",403);
  }

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const activityType = String(body.value?.activityType ?? "").trim();
  if (!ACTIVITY_TYPES.has(activityType)) {
    return jsonError("invalid_activity_type", 400);
  }

  const now = Math.floor(Date.now() / 1000);
  const refreshedClaims = {
    ...verification.claims,
    lastActivityAt: now,
    expiresAt: now + SESSION_TTL_SECONDS,
  };
  const capability = await mintCapability(refreshedClaims, env);

  logSecurityEvent("session.renewed", refreshedClaims, { activityType });

  return jsonResponse({
    status: "ok",
    activityType,
    capability,
    session: publicSession(refreshedClaims),
  });
}

export async function authorizeCapabilityRequest(request, env, leagueId, requiredScope) {
  if (!CAPABILITY_SCOPES.has(requiredScope)) {
    return {
      ok: false,
      response: jsonError("invalid_required_scope", 500),
    };
  }

  const verification = await verifyCapability(getBearerToken(request), env);
  if (!verification.ok) {
    return {
      ok: false,
      response: jsonError(verification.error, verification.status ?? 401),
    };
  }

  if (verification.claims.leagueId !== leagueId) {
    return {
      ok: false,
      response: jsonError("capability_wrong_league", 403),
    };
  }

  if (!verification.claims.scopes.includes(requiredScope)) {
    return {
      ok: false,
      response: jsonError("insufficient_scope", 403, { requiredScope }),
    };
  }

  return { ok: true, session: publicSession(verification.claims) };
}

export async function handleCapabilitySessionRequest(request, url, env, leagueId) {
  if (url.pathname === "/v1/auth/session" && request.method === "GET") {
    return handleGetSession(request, env, leagueId);
  }

  if (url.pathname === "/v1/auth/sessions" && request.method === "POST") {
    return handleIssueSession(request, env, leagueId);
  }

  if (url.pathname === "/v1/auth/session/activity" && request.method === "POST") {
    return handleSessionActivity(request, env, leagueId);
  }

  return null;
}


// Caller must supply a server-authenticated Discord principal, never a client-declared ID.
// This public-player flow cannot request staff or room-management scopes.
export async function issueRecorderCapability(env,leagueId,discordUserId,deviceId){
 if(typeof deviceId!=="string"||! /^[0-9a-f]{32}$/.test(deviceId))return jsonError("recorder_pairing_required",403);
 const id=normalizeDiscordUserId(discordUserId);
 if(!id||!env?.OPS_CONTROL_DB)return jsonError("registered_player_required",403);
 const identity=await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,id);
 if(!identity||!Number.isSafeInteger(identity.tmidNumber)||identity.tmidNumber<1||!identity.tmAccountId)
  return jsonError("registered_player_required",403);
 const now=Math.floor(Date.now()/1000);
 const claims={version:SESSION_VERSION,sessionId:crypto.randomUUID(),leagueId,
 actor:{discordUserId:id,tmid:identity.tmid,tmidNumber:identity.tmidNumber,tmAccountId:identity.tmAccountId},
 ...(deviceId?{deviceId}:{}),source:"recorder",scopes:["submission.upload"],issuedAt:now,lastActivityAt:now,expiresAt:now+SESSION_TTL_SECONDS};
 const capability=await mintCapability(claims,env);
 if(!capability)return jsonError("capability_sessions_not_configured",503);
 logSecurityEvent("recorder.session.issued",claims);
 return jsonResponse({status:"ok",capability,session:publicSession(claims)});
}
