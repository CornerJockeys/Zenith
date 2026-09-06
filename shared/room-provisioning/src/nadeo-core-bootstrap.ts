export const NADEO_CORE_BOOTSTRAP_BASE_URL = "https://prod.trackmania.core.nadeo.online";

export interface NadeoCoreBootstrapOptions {
  fetchImpl?: typeof fetch;
  authBaseUrl?: string;
  userAgent?: string;
  writeCoreRefreshToken?: (refreshToken: string) => void | Promise<void>;
}

export interface NadeoCoreBootstrapResult {
  coreAccessToken: string;
  coreRefreshToken: string;
  liveAccessToken: string;
  liveRefreshToken: string;
}

interface NadeoTokenResponse {
  accessToken?: string;
  refreshToken?: string;
}

interface JwtPayload {
  aud?: string;
  exp?: number;
}

function decodeJwtPayload(token: string, label: string): JwtPayload {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error(`${label} access token is not a JWT`);
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as JwtPayload;
  } catch {
    throw new Error(`Could not decode ${label} access token payload`);
  }
}

function requireTokenPair(result: NadeoTokenResponse, label: string): { accessToken: string; refreshToken: string } {
  const accessToken = result.accessToken?.trim();
  const refreshToken = result.refreshToken?.trim();
  if (!accessToken || !refreshToken) {
    throw new Error(`${label} response did not include both access and refresh tokens`);
  }
  return { accessToken, refreshToken };
}

export class NadeoCoreBootstrapper {
  private readonly fetchImpl: typeof fetch;
  private readonly authBaseUrl: string;
  private readonly userAgent: string;

  constructor(private readonly options: NadeoCoreBootstrapOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.authBaseUrl = (options.authBaseUrl ?? NADEO_CORE_BOOTSTRAP_BASE_URL).replace(/\/$/, "");
    this.userAgent = options.userAgent ?? "tm-league-setup/nadeo-core-bootstrap";
  }

  async bootstrapFromRefreshToken(coreRefreshToken: string): Promise<NadeoCoreBootstrapResult> {
    const seed = coreRefreshToken.trim();
    if (!seed) throw new Error("A NadeoCore refresh token is required");

    const coreResponse = await this.fetchImpl(`${this.authBaseUrl}/v2/authentication/token/refresh`, {
      method: "POST",
      headers: {
        Authorization: `nadeo_v1 t=${seed}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": this.userAgent,
      },
    });

    const coreText = await coreResponse.text();
    if (!coreResponse.ok) {
      throw new Error(`NadeoCore refresh failed with ${coreResponse.status} ${coreResponse.statusText}: ${coreText.slice(0, 500)}`);
    }

    const core = requireTokenPair(JSON.parse(coreText) as NadeoTokenResponse, "NadeoCore refresh");
    const corePayload = decodeJwtPayload(core.accessToken, "NadeoCore");
    if (corePayload.aud !== "NadeoServices") {
      throw new Error(`NadeoCore refresh returned unexpected audience ${corePayload.aud ?? "(missing)"}`);
    }
    if (!corePayload.exp) throw new Error("NadeoCore access token did not include an expiration time");

    if (core.refreshToken !== seed && this.options.writeCoreRefreshToken) {
      await this.options.writeCoreRefreshToken(core.refreshToken);
    }

    const liveResponse = await this.fetchImpl(`${this.authBaseUrl}/v2/authentication/token/nadeoservices`, {
      method: "POST",
      headers: {
        Authorization: `nadeo_v1 t=${core.accessToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": this.userAgent,
      },
      body: JSON.stringify({ audience: "NadeoLiveServices" }),
    });

    const liveText = await liveResponse.text();
    if (!liveResponse.ok) {
      throw new Error(`NadeoLiveServices derivation failed with ${liveResponse.status} ${liveResponse.statusText}: ${liveText.slice(0, 500)}`);
    }

    const live = requireTokenPair(JSON.parse(liveText) as NadeoTokenResponse, "NadeoLiveServices derivation");
    const livePayload = decodeJwtPayload(live.accessToken, "NadeoLiveServices");
    if (livePayload.aud !== "NadeoLiveServices") {
      throw new Error(`NadeoLiveServices derivation returned unexpected audience ${livePayload.aud ?? "(missing)"}`);
    }
    if (!livePayload.exp) throw new Error("NadeoLiveServices access token did not include an expiration time");

    return {
      coreAccessToken: core.accessToken,
      coreRefreshToken: core.refreshToken,
      liveAccessToken: live.accessToken,
      liveRefreshToken: live.refreshToken,
    };
  }
}
