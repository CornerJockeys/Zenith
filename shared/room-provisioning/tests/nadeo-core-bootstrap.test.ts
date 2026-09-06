import { describe, expect, it, vi } from "vitest";
import { NadeoCoreBootstrapper } from "../src/nadeo-core-bootstrap.js";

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

describe("NadeoCoreBootstrapper", () => {
  it("refreshes NadeoCore, persists rotation, and derives a NadeoLiveServices token pair", async () => {
    const coreAccessToken = jwt({ aud: "NadeoServices", exp: 1_900_000_000 });
    const liveAccessToken = jwt({ aud: "NadeoLiveServices", exp: 1_900_000_000 });
    const writeCoreRefreshToken = vi.fn(async () => undefined);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        accessToken: coreAccessToken,
        refreshToken: "rotated-core-refresh",
      }))
      .mockResolvedValueOnce(jsonResponse({
        accessToken: liveAccessToken,
        refreshToken: "live-refresh",
      }));

    const bootstrapper = new NadeoCoreBootstrapper({
      fetchImpl: fetchImpl as typeof fetch,
      userAgent: "tm-league-setup/test",
      writeCoreRefreshToken,
    });

    await expect(bootstrapper.bootstrapFromRefreshToken("core-seed")).resolves.toEqual({
      coreAccessToken,
      coreRefreshToken: "rotated-core-refresh",
      liveAccessToken,
      liveRefreshToken: "live-refresh",
    });

    expect(writeCoreRefreshToken).toHaveBeenCalledWith("rotated-core-refresh");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      "https://prod.trackmania.core.nadeo.online/v2/authentication/token/refresh",
    );
    expect(fetchImpl.mock.calls[0][1]).toEqual(expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: "nadeo_v1 t=core-seed" }),
    }));
    expect(fetchImpl.mock.calls[1][0]).toBe(
      "https://prod.trackmania.core.nadeo.online/v2/authentication/token/nadeoservices",
    );
    expect(fetchImpl.mock.calls[1][1]).toEqual(expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: `nadeo_v1 t=${coreAccessToken}` }),
      body: JSON.stringify({ audience: "NadeoLiveServices" }),
    }));
  });

  it("rejects an unexpected NadeoCore audience before deriving LiveServices", async () => {
    const wrongAccessToken = jwt({ aud: "NadeoLiveServices", exp: 1_900_000_000 });
    const fetchImpl = vi.fn(async () => jsonResponse({
      accessToken: wrongAccessToken,
      refreshToken: "rotated-core-refresh",
    }));
    const bootstrapper = new NadeoCoreBootstrapper({ fetchImpl: fetchImpl as typeof fetch });

    await expect(bootstrapper.bootstrapFromRefreshToken("core-seed"))
      .rejects.toThrow("unexpected audience NadeoLiveServices");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects a derived token for the wrong audience", async () => {
    const coreAccessToken = jwt({ aud: "NadeoServices", exp: 1_900_000_000 });
    const wrongLiveAccessToken = jwt({ aud: "NadeoServices", exp: 1_900_000_000 });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({
        accessToken: coreAccessToken,
        refreshToken: "rotated-core-refresh",
      }))
      .mockResolvedValueOnce(jsonResponse({
        accessToken: wrongLiveAccessToken,
        refreshToken: "live-refresh",
      }));
    const bootstrapper = new NadeoCoreBootstrapper({ fetchImpl: fetchImpl as typeof fetch });

    await expect(bootstrapper.bootstrapFromRefreshToken("core-seed"))
      .rejects.toThrow("unexpected audience NadeoServices");
  });

  it("does not expose the Core refresh token in failures", async () => {
    const fetchImpl = vi.fn(async () => new Response("unauthorized", {
      status: 401,
      statusText: "Unauthorized",
    }));
    const bootstrapper = new NadeoCoreBootstrapper({ fetchImpl: fetchImpl as typeof fetch });

    const promise = bootstrapper.bootstrapFromRefreshToken("secret-core-refresh");
    await expect(promise).rejects.toThrow("401 Unauthorized: unauthorized");
    await expect(promise).rejects.not.toThrow("secret-core-refresh");
  });
});
