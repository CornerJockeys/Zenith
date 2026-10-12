import type { PlayerIdentityResolver, ResolvedPlayerIdentity } from '../core/player-identity.js';

interface PlayerApiResponse {
  tmid?: unknown;
  accountId?: unknown;
  leagueName?: unknown;
  discordId?: unknown;
  division?: unknown;
}

export class TmLeagueApiPlayerResolver implements PlayerIdentityResolver {
  constructor(private readonly baseUrl: string) {}

  async resolveByDiscordId(discordId: string): Promise<ResolvedPlayerIdentity | null> {
    const normalizedDiscordId = discordId.trim();
    if (!normalizedDiscordId) return null;

    const response = await fetch(
      `${this.baseUrl.replace(/\/$/, '')}/v1/players/discord/${encodeURIComponent(normalizedDiscordId)}`,
      { headers: { accept: 'application/json' } },
    );

    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`TM League API player lookup failed with status ${response.status}`);
    }

    const data = (await response.json()) as PlayerApiResponse;
    const tmid = typeof data.tmid === 'string' ? data.tmid.trim().toUpperCase() : '';
    const accountId = typeof data.accountId === 'string' ? data.accountId.trim() : '';
    const leagueName = typeof data.leagueName === 'string' ? data.leagueName.trim() : '';
    const responseDiscordId = typeof data.discordId === 'string' ? data.discordId.trim() : '';

    if (!/^TM[1-9]\d*$/.test(tmid) || !accountId || !leagueName || responseDiscordId !== normalizedDiscordId) {
      throw new Error('TM League API returned an invalid player identity payload');
    }

    return {
      playerId: tmid,
      leagueName,
      discordId: responseDiscordId,
      division: typeof data.division === 'string' && data.division.trim() ? data.division.trim() : null,
    };
  }
}
