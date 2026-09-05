import { describe, expect, it, vi } from 'vitest';
import { NadeoLiveServicesClient } from '../src/integrations/nadeo/live-services-client.js';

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
