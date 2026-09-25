const CORE_AUTH_BASE_URL = "https://prod.trackmania.core.nadeo.online";
const REFRESH_PATH = "/v2/authentication/token/refresh";
const REFRESH_TOKEN_KEY = "nadeo:player:refresh-token";

function requireBinding(env, name) {
  const value = env?.[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function trimSecret(value) {
  return String(value ?? "").trim();
}

function decodeJwtPayload(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function assertNotExpired(label, token) {
  const payload = decodeJwtPayload(token);
  if (payload?.exp && payload.exp * 1000 <= Date.now()) {
    throw new Error(`${label} is already expired`);
  }
  return payload;
}

async function readCurrentRefreshToken(env) {
  const store = requireBinding(env, "NADEO_AUTH_STORE");
  const stored = trimSecret(await store.get(REFRESH_TOKEN_KEY));
  if (stored) return stored;

  const bootstrap = trimSecret(env?.NADEO_REFRESH_TOKEN_BOOTSTRAP);
  if (!bootstrap) {
    throw new Error(
      "No Nadeo refresh token is stored and NADEO_REFRESH_TOKEN_BOOTSTRAP is not configured",
    );
  }

  return bootstrap;
}

async function persistRefreshToken(env, token) {
  const store = requireBinding(env, "NADEO_AUTH_STORE");
  await store.put(REFRESH_TOKEN_KEY, token);
}

export async function rotateNadeoRefreshToken(env, fetchImpl = fetch) {
  const currentRefreshToken = await readCurrentRefreshToken(env);
  assertNotExpired("Current Nadeo refresh token", currentRefreshToken);

  const authBaseUrl = trimSecret(env?.NADEO_CORE_AUTH_BASE_URL || CORE_AUTH_BASE_URL).replace(
    /\/$/,
    "",
  );
  const userAgent =
    trimSecret(env?.NADEO_AUTH_USER_AGENT) || "tm-league-setup/nadeo-auth-worker";

  const response = await fetchImpl(`${authBaseUrl}${REFRESH_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `nadeo_v1 t=${currentRefreshToken}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": userAgent,
    },
  });

  if (!response.ok) {
    throw new Error(`Nadeo token refresh failed with HTTP ${response.status}`);
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Nadeo token refresh returned non-JSON content");
  }

  const accessToken = trimSecret(result?.accessToken);
  const nextRefreshToken = trimSecret(result?.refreshToken);

  if (!accessToken) {
    throw new Error("Nadeo token refresh response did not include an accessToken");
  }
  if (!nextRefreshToken) {
    throw new Error("Nadeo token refresh response did not include a refreshToken");
  }

  const accessPayload = assertNotExpired("New Nadeo access token", accessToken);
  assertNotExpired("New Nadeo refresh token", nextRefreshToken);

  if (accessPayload?.aud && accessPayload.aud !== "NadeoLiveServices") {
    throw new Error(`Unexpected refreshed access-token audience: ${accessPayload.aud}`);
  }

  await persistRefreshToken(env, nextRefreshToken);

  return {
    rotated: nextRefreshToken !== currentRefreshToken,
    refreshedAt: new Date().toISOString(),
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (
      request.method !== "POST" ||
      url.pathname !== "/internal/bootstrap/rotate"
    ) {
      return new Response("Not Found", { status: 404 });
    }

    const expectedToken = trimSecret(env?.NADEO_BOOTSTRAP_TRIGGER_TOKEN);

    if (!expectedToken) {
      return jsonResponse(
        { error: "bootstrap_trigger_not_configured" },
        503,
      );
    }

    const authorization = request.headers.get("Authorization") ?? "";

    if (authorization !== `Bearer ${expectedToken}`) {
      return jsonResponse({ error: "unauthorized" }, 401);
    }

    try {
      const result = await rotateNadeoRefreshToken(env);

      return jsonResponse({
        rotated: result.rotated,
        refreshedAt: result.refreshedAt,
      });
    } catch (error) {
      console.error("nadeo.bootstrap.refresh.failed", {
        message: error instanceof Error ? error.message : String(error),
      });

      return jsonResponse({ error: "rotation_failed" }, 500);
    }
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      rotateNadeoRefreshToken(env)
        .then((result) => {
          console.info("nadeo.refresh.succeeded", result);
        })
        .catch((error) => {
          console.error("nadeo.refresh.failed", {
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }),
    );
  },
};
