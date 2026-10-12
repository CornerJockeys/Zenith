import type {
  LeaguePlayerProfile,
  PlayerProfileProvider,
  PlayerSearchCandidate,
} from '../core/player-profile.js';

interface SearchResponse {
  players?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export class TmLeagueApiPlayerProfileProvider implements PlayerProfileProvider {
  constructor(private readonly baseUrl: string) {}

  private endpoint(path: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}${path}`;
  }

  async getByLeagueName(leagueName: string): Promise<LeaguePlayerProfile | null> {
    const normalizedLeagueName = leagueName.trim();
    if (!normalizedLeagueName) return null;

    const response = await fetch(
      this.endpoint(`/v1/players/name/${encodeURIComponent(normalizedLeagueName)}`),
      { headers: { accept: 'application/json' } },
    );

    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`TM League API player profile lookup failed with status ${response.status}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    const tmid = asString(data.tmid).toUpperCase();
    const accountId = asString(data.accountId);
    const responseLeagueName = asString(data.leagueName);
    const tmName = asString(data.tmName);

    if (!/^TM[1-9]\d*$/.test(tmid) || !accountId || !responseLeagueName || !tmName) {
      throw new Error('TM League API returned an invalid player profile payload');
    }

    return {
      playerId: tmid,
      accountId,
      leagueName: responseLeagueName,
      tmName,
      discordId: asString(data.discordId) || null,
      team: asString(data.team) || null,
      division: asString(data.division) || null,
      rostered: data.rostered === true,
      attributes: data,
    };
  }

  async search(query: string, limit = 25): Promise<PlayerSearchCandidate[]> {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit) || 25, 25));
    const url = new URL(this.endpoint('/v1/players/search'));
    url.searchParams.set('q', query.trim());
    url.searchParams.set('limit', String(safeLimit));

    const response = await fetch(url, { headers: { accept: 'application/json' } });
    if (!response.ok) {
      throw new Error(`TM League API player search failed with status ${response.status}`);
    }

    const payload = (await response.json()) as SearchResponse;
    if (!Array.isArray(payload.players)) return [];

    return payload.players
      .map((value) => {
        if (!value || typeof value !== 'object') return null;
        const record = value as Record<string, unknown>;
        const leagueName = asString(record.leagueName);
        const tmName = asString(record.tmName);
        if (!leagueName) return null;
        return { leagueName, tmName };
      })
      .filter((value): value is PlayerSearchCandidate => value !== null)
      .slice(0, safeLimit);
  }
}
