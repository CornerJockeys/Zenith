import { describe, expect, it, vi } from "vitest";
import {
  NadeoUbisoftBootstrapper,
  TRACKMANIA_UBISOFT_APP_ID,
} from "../src/nadeo-ubisoft-bootstrap.js";

function jwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("NadeoUbisoftBootstrapper", () => {
  it("exchanges Ubisoft credentials for NadeoLiveServices access and refresh tokens", async () => {
    const accessToken = jwt({ aud: "NadeoLiveServices", exp: 1_900_000_000 });
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (value.includes("public-ubiservices.ubi.com")) {
        return jsonResponse({ ticket: "ubi-ticket" });
      }
      if (value.endsWith("/v2/authentication/token/ubiservices")) {
        return jsonResponse({ accessToken, refreshToken: "refresh-token" });
      }
      return jsonResponse({ error: "unexpected" }, 404);
    });

    const bootstrapper = new NadeoUbisoftBootstrapper({
      fetchImpl: fetchImpl as typeof fetch,
      userAgent: "tm-league-setup/test",
    });

    await expect(
      bootstrapper.bootstrap({ username: "league@example.com", password: "password" }),
    ).resolves.toEqual({ accessToken, refreshToken: "refresh-token" });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const first = fetchImpl.mock.calls[0];
    expect(first[1]).toEqual(expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({
        "Ubi-AppId": TRACKMANIA_UBISOFT_APP_ID,
        "Ubi-RequestedPlatformType": "uplay",
        "User-Agent": "tm-league-setup/test",
      }),
    }));
    expect((first[1]?.headers as Record<string, string>).Authorization).toMatch(/^Basic /);

    const second = fetchImpl.mock.calls[1];
    expect(second[1]).toEqual(expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ audience: "NadeoLiveServices" }),
      headers: expect.objectContaining({ Authorization: "ubi_v1 t=ubi-ticket" }),
    }));
  });

  it("rejects a token for the wrong audience", async () => {
    const accessToken = jwt({ aud: "NadeoServices", exp: 1_900_000_000 });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ ticket: "ubi-ticket" }))
      .mockResolvedValueOnce(jsonResponse({ accessToken, refreshToken: "refresh-token" }));

    const bootstrapper = new NadeoUbisoftBootstrapper({ fetchImpl: fetchImpl as typeof fetch });
    await expect(
      bootstrapper.bootstrap({ username: "league@example.com", password: "password" }),
    ).rejects.toThrow("unexpected audience NadeoServices");
  });

  it("reports sanitized Ubisoft failure details without exposing credentials", async () => {
    const username = "secret@example.com";
    const password = "super-secret-password";
    const basic = Buffer.from(`${username}:${password}`, "utf8").toString("base64");
    const fetchImpl = vi.fn(async () => jsonResponse({
      errorCode: 42,
      message: `Challenge for ${username}`,
      authorization: `Basic ${basic}`,
    }, 403));
    const bootstrapper = new NadeoUbisoftBootstrapper({ fetchImpl: fetchImpl as typeof fetch });

    const promise = bootstrapper.bootstrap({ username, password });
    await expect(promise).rejects.toThrow("Ubisoft authentication failed with 403");
    await expect(promise).rejects.toThrow("errorCode");
    await expect(promise).rejects.toThrow("[redacted]");
    await expect(promise).rejects.not.toThrow(username);
    await expect(promise).rejects.not.toThrow(password);
    await expect(promise).rejects.not.toThrow(basic);
  });
});
