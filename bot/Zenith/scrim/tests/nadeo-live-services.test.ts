import { describe, expect, it, vi } from 'vitest';
import { NadeoLiveServicesClient } from '@tm-league/room-provisioning';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('NadeoLiveServicesClient', () => {
  it('lists clubs with the Nadeo authorization header', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse({
      clubList: [{ id: 123, name: 'MLE' }],
    }));
    const client = new NadeoLiveServicesClient({
      accessToken: 'test-token',
      fetchImpl: fetchImpl as typeof fetch,
    });

    await expect(client.listMyClubs()).resolves.toEqual([{ id: 123, name: 'MLE' }]);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://live-services.trackmania.nadeo.live/api/token/club/mine?length=100&offset=0',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'nadeo_v1 t=test-token' }),
      }),
    );
  });

  it('uses a provider-supplied access token', async () => {
    const getAccessToken = vi.fn().mockResolvedValue('provider-token');
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse({ id: 42, name: 'MLE' }));
    const client = new NadeoLiveServicesClient({
      accessTokenProvider: { getAccessToken },
      fetchImpl: fetchImpl as typeof fetch,
    });

    await expect(client.getClub(42)).resolves.toMatchObject({ id: 42, name: 'MLE' });
    expect(getAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://live-services.trackmania.nadeo.live/api/token/club/42',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'nadeo_v1 t=provider-token' }),
      }),
    );
  });

  it('reads a club and its activities without write calls', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const value = String(url);
      if (value.endsWith('/api/token/club/42')) {
        return jsonResponse({ id: 42, name: 'MLE' });
      }
      if (value.includes('/api/token/club/42/activity?')) {
        return jsonResponse({
          activityList: [
            { id: 7, activityId: 7, clubId: 42, name: 'Scrim Room', activityType: 'room' },
          ],
          itemCount: 1,
        });
      }
      return jsonResponse({ error: 'unexpected route' }, 404);
    });
    const client = new NadeoLiveServicesClient({
      accessToken: 'test-token',
      fetchImpl: fetchImpl as typeof fetch,
    });

    await expect(client.getClub(42)).resolves.toMatchObject({ id: 42, name: 'MLE' });
    await expect(client.listClubActivities(42)).resolves.toMatchObject({ itemCount: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const call of fetchImpl.mock.calls) {
      expect(call[1]?.method).toBe('GET');
    }
  });

  it('edits a room through the Club room edit endpoint', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse({ ok: true }));
    const client = new NadeoLiveServicesClient({
      accessToken: 'test-token',
      fetchImpl: fetchImpl as typeof fetch,
    });
    const payload = {
      name: 'TMLS EDIT TEST',
      region: 'ca-central',
      maxPlayersPerServer: 6,
      script: 'TrackMania/TM_Teams_Online.Script.txt',
      settings: [{ key: 'S_PointsLimit', value: '5', type: 'integer' as const }],
      maps: ['uid-a'],
      scalable: 0 as const,
      password: 1 as const,
    };

    await client.editClubRoom(144574, 1163159, payload);

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://live-services.trackmania.nadeo.live/api/token/club/144574/room/1163159/edit',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    );
  });

  it('surfaces Nadeo errors without exposing the access token', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('permission denied', {
      status: 403,
      statusText: 'Forbidden',
    }));
    const client = new NadeoLiveServicesClient({
      accessToken: 'secret-token',
      fetchImpl: fetchImpl as typeof fetch,
    });

    await expect(client.getClub(42)).rejects.toThrow('403 Forbidden: permission denied');
    await expect(client.getClub(42)).rejects.not.toThrow('secret-token');
  });
});
