import { describe, expect, it, vi } from "vitest";
import { NadeoRefreshTokenProvider } from "../src/nadeo-access-token-provider.js";

function jwt(expSeconds: number, audience = "NadeoLiveServices"): string {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ exp: expSeconds, aud: audience })).toString("base64url");
  return `${header}.${payload}.signature`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("NadeoRefreshTokenProvider", () => {
  it("refreshes once, caches the access token, and persists a rotated refresh token", async () => {
    const now = 1_800_000_000_000;
    const accessToken = jwt(Math.floor(now / 1000) + 3600);
    const writeRefreshToken = vi.fn(async () => undefined);
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ accessToken, refreshToken: "rotated-refresh" }),
    );

    const provider = new NadeoRefreshTokenProvider({
      readRefreshToken: async () => "original-refresh",
      writeRefreshToken,
      fetchImpl: fetchImpl as typeof fetch,
      now: () => now,
    });

    await expect(provider.getAccessToken()).resolves.toBe(accessToken);
    await expect(provider.getAccessToken()).resolves.toBe(accessToken);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://prod.trackmania.core.nadeo.online/v2/authentication/token/refresh",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "nadeo_v1 t=original-refresh" }),
      }),
    );
    expect(writeRefreshToken).toHaveBeenCalledWith("rotated-refresh");
  });

  it("retains a rotated refresh token in memory even without a persistence callback", async () => {
    let now = 1_800_000_000_000;
    const firstAccessToken = jwt(Math.floor(now / 1000) + 120);
    const secondAccessToken = jwt(Math.floor(now / 1000) + 7200);
    const readRefreshToken = vi.fn(() => "original-refresh");
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: firstAccessToken, refreshToken: "rotated-refresh" }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: secondAccessToken, refreshToken: "rotated-again" }));

    const provider = new NadeoRefreshTokenProvider({
      readRefreshToken,
      fetchImpl: fetchImpl as typeof fetch,
      now: () => now,
      refreshSkewMs: 60_000,
    });

    await expect(provider.getAccessToken()).resolves.toBe(firstAccessToken);
    now += 61_000;
    await expect(provider.getAccessToken()).resolves.toBe(secondAccessToken);

    expect(readRefreshToken).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1]).toEqual(expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "nadeo_v1 t=rotated-refresh" }),
    }));
  });

  it("serializes concurrent refresh attempts", async () => {
    const now = 1_800_000_000_000;
    const accessToken = jwt(Math.floor(now / 1000) + 3600);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl = vi.fn(async () => {
      await gate;
      return jsonResponse({ accessToken, refreshToken: "same-refresh" });
    });

    const provider = new NadeoRefreshTokenProvider({
      readRefreshToken: () => "same-refresh",
      fetchImpl: fetchImpl as typeof fetch,
      now: () => now,
    });

    const first = provider.getAccessToken();
    const second = provider.getAccessToken();
    release();

    await expect(Promise.all([first, second])).resolves.toEqual([accessToken, accessToken]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects refreshed tokens for the wrong audience", async () => {
    const now = 1_800_000_000_000;
    const accessToken = jwt(Math.floor(now / 1000) + 3600, "NadeoServices");
    const fetchImpl = vi.fn(async () => jsonResponse({ accessToken, refreshToken: "same-refresh" }));
    const provider = new NadeoRefreshTokenProvider({
      readRefreshToken: () => "same-refresh",
      fetchImpl: fetchImpl as typeof fetch,
      now: () => now,
    });

    await expect(provider.getAccessToken()).rejects.toThrow("unexpected audience NadeoServices");
  });

  it("does not expose the refresh token in refresh errors", async () => {
    const fetchImpl = vi.fn(async () => new Response("unauthorized", {
      status: 401,
      statusText: "Unauthorized",
    }));
    const provider = new NadeoRefreshTokenProvider({
      readRefreshToken: () => "secret-refresh-token",
      fetchImpl: fetchImpl as typeof fetch,
    });

    await expect(provider.getAccessToken()).rejects.toThrow("401 Unauthorized: unauthorized");
    await expect(provider.getAccessToken()).rejects.not.toThrow("secret-refresh-token");
  });
});
