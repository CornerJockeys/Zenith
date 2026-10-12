const DISCORD_API_BASE = "https://discord.com/api/v10";
const PRINCIPAL_CACHE_TTL_MS = 60_000;
const PRINCIPAL_CACHE_STALE_MS = 10 * 60_000;
const principalCache = new Map();

function jsonError(error, status = 500) {
  return Response.json(
    { status: "error", error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function principalCacheKey(guildId, accessToken) {
  return `${guildId}:${accessToken}`;
}

function cachedPrincipal(key, allowStale = false) {
  const entry = principalCache.get(key);
  if (!entry) return null;

  const now = Date.now();
  if (entry.expiresAt > now || (allowStale && entry.staleUntil > now)) {
    return entry.principal;
  }

  principalCache.delete(key);
  return null;
}

function savePrincipal(key, principal) {
  const now = Date.now();
  principalCache.set(key, {
    principal,
    expiresAt: now + PRINCIPAL_CACHE_TTL_MS,
    staleUntil: now + PRINCIPAL_CACHE_STALE_MS,
  });

  if (principalCache.size > 200) {
    const oldest = principalCache.keys().next().value;
    if (oldest) principalCache.delete(oldest);
  }
}

export async function exchangeActivityCode(request, env) {
  const applicationId = String(env?.DISCORD_APPLICATION_ID ?? "").trim();
  const clientSecret = String(env?.DISCORD_CLIENT_SECRET ?? "").trim();

  if (!applicationId || !clientSecret) {
    return jsonError("activity_oauth_not_configured", 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid_json", 400);
  }

  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!code || code.length > 2048) {
    return jsonError("discord_authorization_code_required", 400);
  }

  const tokenResponse = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: applicationId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      code,
    }),
  });

  let payload = {};
  try {
    payload = await tokenResponse.json();
  } catch {
    payload = {};
  }

  const accessToken =
    typeof payload?.access_token === "string" ? payload.access_token.trim() : "";

  if (!tokenResponse.ok || !accessToken) {
    console.error("Zenith Activity token exchange failed", tokenResponse.status);
    return jsonError("discord_authorization_failed", 401);
  }

  return Response.json(
    { access_token: accessToken },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function bearerToken(request) {
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return "";
  return authorization.slice("Bearer ".length).trim();
}

export async function authenticateActivityRequest(request, env) {
  const accessToken = bearerToken(request);
  const guildId = String(request.headers.get("x-zenith-guild-id") ?? "").trim();

  if (!accessToken || !/^\d{10,25}$/.test(guildId)) {
    return {
      ok: false,
      response: jsonError("activity_authentication_required", 401),
    };
  }

  const cacheKey = principalCacheKey(guildId, accessToken);
  const fresh = cachedPrincipal(cacheKey);
  if (fresh) return { ok: true, principal: fresh };

  const headers = { Authorization: `Bearer ${accessToken}` };

  let userResponse;
  let memberResponse;
  try {
    [userResponse, memberResponse] = await Promise.all([
      fetch(`${DISCORD_API_BASE}/users/@me`, { headers }),
      fetch(`${DISCORD_API_BASE}/users/@me/guilds/${guildId}/member`, { headers }),
    ]);
  } catch (error) {
    const stale = cachedPrincipal(cacheKey, true);
    if (stale) {
      console.warn("Discord Activity verification temporarily unavailable; using cached principal", error);
      return { ok: true, principal: stale };
    }
    throw error;
  }

  if (!userResponse.ok || !memberResponse.ok) {
    const stale = cachedPrincipal(cacheKey, true);
    const retryable =
      userResponse.status === 429 ||
      userResponse.status >= 500 ||
      memberResponse.status === 429 ||
      memberResponse.status >= 500;

    if (stale && retryable) {
      console.warn("Discord Activity verification temporarily unavailable; using cached principal");
      return { ok: true, principal: stale };
    }

    console.error(
      "Discord Activity verification failed",
      userResponse.status,
      memberResponse.status,
    );
    return {
      ok: false,
      response: jsonError("discord_activity_session_invalid", 401),
    };
  }

  const user = await userResponse.json();
  const member = await memberResponse.json();

  if (!user?.id) {
    return {
      ok: false,
      response: jsonError("discord_user_invalid", 401),
    };
  }

  const principal = {
    guildId,
    userId: String(user.id),
    username: String(user.username ?? ""),
    displayName:
      String(user.global_name ?? "").trim() ||
      String(user.username ?? "").trim() ||
      "Zenith Member",
    roleIds: Array.isArray(member?.roles)
      ? member.roles.filter((roleId) => typeof roleId === "string")
      : [],
  };

  savePrincipal(cacheKey, principal);
  return { ok: true, principal };
}
