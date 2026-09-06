const CORE_AUTH_BASE_URL = "https://prod.trackmania.core.nadeo.online";
const REFRESH_PATH = "/v2/authentication/token/refresh";

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function decodeJwtPayload(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;

  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

function formatExpiry(payload) {
  if (!payload?.exp || !Number.isFinite(payload.exp)) return "unknown";
  return new Date(payload.exp * 1000).toISOString();
}

function formatRemaining(payload) {
  if (!payload?.exp || !Number.isFinite(payload.exp)) return "unknown";

  const remainingMs = payload.exp * 1000 - Date.now();
  const sign = remainingMs < 0 ? "expired " : "";
  const absoluteMs = Math.abs(remainingMs);
  const days = Math.floor(absoluteMs / 86_400_000);
  const hours = Math.floor((absoluteMs % 86_400_000) / 3_600_000);
  const minutes = Math.floor((absoluteMs % 3_600_000) / 60_000);
  return `${sign}${days}d ${hours}h ${minutes}m`;
}

function logTokenMetadata(label, token) {
  const payload = decodeJwtPayload(token);
  console.log(`${label} expiry: ${formatExpiry(payload)}`);
  console.log(`${label} remaining: ${formatRemaining(payload)}`);
  if (payload?.aud) console.log(`${label} audience: ${payload.aud}`);
  return payload;
}

async function main() {
  const refreshToken = requireEnv("NADEO_REFRESH_TOKEN");
  const outputPath = requireEnv("NADEO_REFRESH_TOKEN_OUT");
  const authBaseUrl = (process.env.NADEO_CORE_AUTH_BASE_URL?.trim() || CORE_AUTH_BASE_URL).replace(/\/$/, "");
  const userAgent = process.env.NADEO_AUTH_USER_AGENT?.trim() || "tm-league-setup/nadeo-refresh-watch";

  // Defense in depth. GitHub already masks repository secrets, but explicitly mask
  // every token value this process handles before any further logging.
  console.log(`::add-mask::${refreshToken}`);

  const currentPayload = logTokenMetadata("Current refresh token", refreshToken);
  if (currentPayload?.exp && currentPayload.exp * 1000 <= Date.now()) {
    throw new Error("Current Nadeo refresh token is already expired");
  }

  const response = await fetch(`${authBaseUrl}${REFRESH_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `nadeo_v1 t=${refreshToken}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": userAgent,
    },
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Nadeo token refresh failed with HTTP ${response.status} ${response.statusText}`);
  }

  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error("Nadeo token refresh returned non-JSON content");
  }

  const accessToken = result.accessToken?.trim();
  const nextRefreshToken = result.refreshToken?.trim();

  if (!accessToken) {
    throw new Error("Nadeo token refresh response did not include an accessToken");
  }
  if (!nextRefreshToken) {
    throw new Error("Nadeo token refresh response did not include a refreshToken");
  }

  console.log(`::add-mask::${accessToken}`);
  console.log(`::add-mask::${nextRefreshToken}`);

  const accessPayload = logTokenMetadata("New access token", accessToken);
  const nextRefreshPayload = logTokenMetadata("New refresh token", nextRefreshToken);

  if (accessPayload?.exp && accessPayload.exp * 1000 <= Date.now()) {
    throw new Error("Nadeo returned an already-expired access token");
  }
  if (nextRefreshPayload?.exp && nextRefreshPayload.exp * 1000 <= Date.now()) {
    throw new Error("Nadeo returned an already-expired refresh token");
  }

  // The existing room-provisioning code expects the renewable player token chain
  // used for NadeoLiveServices. Fail closed if a JWT explicitly reports a different
  // access-token audience. If the token format ever becomes opaque, expiry/audience
  // logging gracefully becomes "unknown" instead of exposing token contents.
  if (accessPayload?.aud && accessPayload.aud !== "NadeoLiveServices") {
    throw new Error(`Unexpected refreshed access-token audience: ${accessPayload.aud}`);
  }

  const rotated = nextRefreshToken !== refreshToken;
  console.log(`Refresh token rotated: ${rotated ? "yes" : "no"}`);

  const fs = await import("node:fs/promises");
  await fs.writeFile(outputPath, `${nextRefreshToken}\n`, { mode: 0o600 });
  console.log("New refresh token written to the protected runner handoff file.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
