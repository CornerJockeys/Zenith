export const UBISOFT_SESSION_URL = "https://public-ubiservices.ubi.com/v3/profiles/sessions";
export const TRACKMANIA_UBISOFT_APP_ID = "86263886-327a-4328-ac69-527f0d20a237";

export interface UbisoftCredentials {
  username: string;
  password: string;
}

export interface NadeoTokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface NadeoUbisoftBootstrapOptions {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  ubisoftSessionUrl?: string;
  authBaseUrl?: string;
  ubisoftAppId?: string;
}

interface UbisoftSessionResponse {
  ticket?: string;
}

interface NadeoBootstrapResponse {
  accessToken?: string;
  refreshToken?: string;
}

interface JwtPayload {
  aud?: string;
  exp?: number;
}

function decodeJwtPayload(token: string): JwtPayload {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Nadeo bootstrap access token is not a JWT");
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as JwtPayload;
  } catch {
    throw new Error("Could not decode Nadeo bootstrap access token payload");
  }
}

function sanitizeFailureBody(text: string, secrets: readonly string[]): string {
  let sanitized = text.trim();
  for (const secret of secrets) {
    if (!secret) continue;
    sanitized = sanitized.split(secret).join("[redacted]");
  }
  sanitized = sanitized.replace(/(?:Basic|ubi_v1|nadeo_v1)\s+[^\s"']+/gi, "[redacted-auth]");
  return sanitized.slice(0, 500);
}

async function describeFailure(response: Response, secrets: readonly string[]): Promise<string> {
  let body = "";
  try {
    body = sanitizeFailureBody(await response.text(), secrets);
  } catch {
    // Status still provides a safe diagnostic if the body cannot be read.
  }
  return body ? `${response.status} ${response.statusText}: ${body}` : `${response.status} ${response.statusText}`;
}

export class NadeoUbisoftBootstrapper {
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;
  private readonly ubisoftSessionUrl: string;
  private readonly authBaseUrl: string;
  private readonly ubisoftAppId: string;

  constructor(options: NadeoUbisoftBootstrapOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.userAgent = options.userAgent ?? "tm-league-setup/nadeo-auth";
    this.ubisoftSessionUrl = options.ubisoftSessionUrl ?? UBISOFT_SESSION_URL;
    this.authBaseUrl = (options.authBaseUrl ?? "https://prod.trackmania.core.nadeo.online").replace(/\/$/, "");
    this.ubisoftAppId = options.ubisoftAppId ?? TRACKMANIA_UBISOFT_APP_ID;
  }

  async bootstrap(credentials: UbisoftCredentials): Promise<NadeoTokenPair> {
    const username = credentials.username.trim();
    const password = credentials.password;
    if (!username) throw new Error("Ubisoft username/email is required");
    if (!password) throw new Error("Ubisoft password is required");

    const basic = Buffer.from(`${username}:${password}`, "utf8").toString("base64");
    const sessionResponse = await this.fetchImpl(this.ubisoftSessionUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "Ubi-AppId": this.ubisoftAppId,
        "Ubi-RequestedPlatformType": "uplay",
        "User-Agent": this.userAgent,
      },
    });

    if (!sessionResponse.ok) {
      const detail = await describeFailure(sessionResponse, [username, password, basic]);
      throw new Error(`Ubisoft authentication failed with ${detail}`);
    }

    const session = await sessionResponse.json() as UbisoftSessionResponse;
    const ticket = session.ticket?.trim();
    if (!ticket) throw new Error("Ubisoft authentication response did not include a ticket");

    const nadeoResponse = await this.fetchImpl(`${this.authBaseUrl}/v2/authentication/token/ubiservices`, {
      method: "POST",
      headers: {
        Authorization: `ubi_v1 t=${ticket}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": this.userAgent,
      },
      body: JSON.stringify({ audience: "NadeoLiveServices" }),
    });

    if (!nadeoResponse.ok) {
      const detail = await describeFailure(nadeoResponse, [ticket]);
      throw new Error(`Nadeo bootstrap failed with ${detail}`);
    }

    const tokens = await nadeoResponse.json() as NadeoBootstrapResponse;
    const accessToken = tokens.accessToken?.trim();
    const refreshToken = tokens.refreshToken?.trim();
    if (!accessToken || !refreshToken) {
      throw new Error("Nadeo bootstrap response did not include both access and refresh tokens");
    }

    const payload = decodeJwtPayload(accessToken);
    if (payload.aud !== "NadeoLiveServices") {
      throw new Error(`Nadeo bootstrap returned unexpected audience ${payload.aud ?? "(missing)"}`);
    }
    if (!payload.exp) throw new Error("Nadeo bootstrap access token did not include an expiration time");

    return { accessToken, refreshToken };
  }
}
