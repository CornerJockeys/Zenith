export const NADEO_CORE_AUTH_BASE_URL = "https://prod.trackmania.core.nadeo.online";

export interface NadeoAccessTokenProvider {
  getAccessToken(): Promise<string>;
}

export interface NadeoRefreshTokenProviderOptions {
  readRefreshToken: () => string | Promise<string>;
  writeRefreshToken?: (refreshToken: string) => void | Promise<void>;
  fetchImpl?: typeof fetch;
  authBaseUrl?: string;
  userAgent?: string;
  now?: () => number;
  refreshSkewMs?: number;
}

interface NadeoRefreshResponse {
  accessToken: string;
  refreshToken?: string;
}

interface JwtPayload {
  aud?: string;
  exp?: number;
}

function decodeJwtPayload(token: string): JwtPayload {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Nadeo access token is not a JWT");
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as JwtPayload;
  } catch {
    throw new Error("Could not decode Nadeo access token payload");
  }
}

export class StaticNadeoAccessTokenProvider implements NadeoAccessTokenProvider {
  constructor(private readonly accessToken: string) {
    if (!accessToken.trim()) throw new Error("A NadeoLiveServices access token is required");
  }

  async getAccessToken(): Promise<string> {
    return this.accessToken;
  }
}

export class NadeoRefreshTokenProvider implements NadeoAccessTokenProvider {
  private readonly fetchImpl: typeof fetch;
  private readonly authBaseUrl: string;
  private readonly userAgent: string;
  private readonly now: () => number;
  private readonly refreshSkewMs: number;
  private cachedAccessToken?: string;
  private cachedAccessTokenExpiresAt = 0;
  private cachedRefreshToken?: string;
  private refreshInFlight?: Promise<string>;

  constructor(private readonly options: NadeoRefreshTokenProviderOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.authBaseUrl = (options.authBaseUrl ?? NADEO_CORE_AUTH_BASE_URL).replace(/\/$/, "");
    this.userAgent = options.userAgent ?? "tm-league-setup/nadeo-auth";
    this.now = options.now ?? (() => Date.now());
    this.refreshSkewMs = options.refreshSkewMs ?? 60_000;
  }

  async getAccessToken(): Promise<string> {
    if (
      this.cachedAccessToken
      && this.cachedAccessTokenExpiresAt - this.refreshSkewMs > this.now()
    ) {
      return this.cachedAccessToken;
    }

    if (!this.refreshInFlight) {
      this.refreshInFlight = this.refreshAccessToken().finally(() => {
        this.refreshInFlight = undefined;
      });
    }
    return this.refreshInFlight;
  }

  private async currentRefreshToken(): Promise<string> {
    if (this.cachedRefreshToken) return this.cachedRefreshToken;
    const refreshToken = (await this.options.readRefreshToken()).trim();
    if (!refreshToken) throw new Error("A Nadeo refresh token is required");
    this.cachedRefreshToken = refreshToken;
    return refreshToken;
  }

  private async refreshAccessToken(): Promise<string> {
    const refreshToken = await this.currentRefreshToken();

    const response = await this.fetchImpl(`${this.authBaseUrl}/v2/authentication/token/refresh`, {
      method: "POST",
      headers: {
        Authorization: `nadeo_v1 t=${refreshToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": this.userAgent,
      },
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Nadeo token refresh ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    }

    const result = JSON.parse(text) as NadeoRefreshResponse;
    if (!result.accessToken?.trim()) {
      throw new Error("Nadeo token refresh response did not include an accessToken");
    }

    const payload = decodeJwtPayload(result.accessToken);
    if (payload.aud !== "NadeoLiveServices") {
      throw new Error(`Nadeo token refresh returned unexpected audience ${payload.aud ?? "(missing)"}`);
    }
    if (!payload.exp) throw new Error("Nadeo access token did not include an expiration time");
    if (payload.exp * 1000 <= this.now()) {
      throw new Error("Nadeo token refresh returned an already-expired access token");
    }

    const rotatedRefreshToken = result.refreshToken?.trim();
    if (rotatedRefreshToken && rotatedRefreshToken !== refreshToken) {
      if (this.options.writeRefreshToken) {
        await this.options.writeRefreshToken(rotatedRefreshToken);
      }
      this.cachedRefreshToken = rotatedRefreshToken;
    }

    this.cachedAccessToken = result.accessToken;
    this.cachedAccessTokenExpiresAt = payload.exp * 1000;
    return result.accessToken;
  }
}
