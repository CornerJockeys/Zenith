import { afterEach, describe, expect, it, vi } from 'vitest';
import { TmLeagueApiPlayerResolver } from '../src/integrations/tm-league-api-player-resolver.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TmLeagueApiPlayerResolver', () => {
  it('uses accountId as the stable player id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      accountId: 'account-123',
      leagueName: 'Player One',
      discordId: 'discord-123',
      division: 'AL',
    }), { status: 200 })));

    const resolver = new TmLeagueApiPlayerResolver('https://example.test');
    await expect(resolver.resolveByDiscordId('discord-123')).resolves.toEqual({
      playerId: 'account-123',
      leagueName: 'Player One',
      discordId: 'discord-123',
      division: 'AL',
    });
  });

  it('returns null when the API has no linked player', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    const resolver = new TmLeagueApiPlayerResolver('https://example.test');
    await expect(resolver.resolveByDiscordId('missing')).resolves.toBeNull();
  });
});
