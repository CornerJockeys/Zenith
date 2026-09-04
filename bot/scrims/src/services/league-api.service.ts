import { config } from '../config.js';
import type { League } from '../types.js';
import { logger } from '../utils/logger.js';
import { leagueConfigService } from './league-config.service.js';

export interface LeaguePlayerProfile {
  accountId: string;
  tmid: string;
  leagueName: string;
  mleName: string;
  tmName: string;
  discordId: string;
  team: string;
  franchiseStaff: string;
  rosterSlot: string;
  salary: number;
  league: string;
  division: string;
  rostered: boolean;
}

export interface LeaguePlayerSearchResult {
  tmid: string;
  leagueName: string;
  mleName: string;
  tmName: string;
  team: string;
  division: string;
  rostered: boolean;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export class LeagueApiService {
  private async fetchPlayer(path: string, lookupLabel: string): Promise<LeaguePlayerProfile | null> {
    const baseUrl = trimTrailingSlash(config.leagueApi.baseUrl);
    const url = `${baseUrl}${path}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(config.leagueApi.timeoutMs),
      });
    } catch (error) {
      logger.error('League API player lookup request failed', { lookupLabel, error });
      throw error;
    }

    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`League API player lookup failed with HTTP ${response.status}`);
    }

    const profile = (await response.json()) as Partial<LeaguePlayerProfile>;
    if (!profile || typeof profile.accountId !== 'string' || typeof profile.league !== 'string') {
      throw new Error('League API returned an invalid player payload');
    }

    const leagueName = String(profile.leagueName ?? profile.mleName ?? '').trim();
    const mleName = String(profile.mleName ?? leagueName).trim();

    return {
      accountId: profile.accountId,
      tmid: String(profile.tmid ?? ''),
      leagueName,
      // Compatibility field for MLE-specific consumers such as the current eligibility card.
      mleName,
      tmName: String(profile.tmName ?? ''),
      discordId: String(profile.discordId ?? ''),
      team: String(profile.team ?? 'FA'),
      franchiseStaff: String(profile.franchiseStaff ?? ''),
      rosterSlot: String(profile.rosterSlot ?? ''),
      salary: Number(profile.salary ?? 0),
      league: profile.league,
      division: String(profile.division ?? ''),
      rostered: Boolean(profile.rostered),
    };
  }

  async getPlayerByDiscordId(discordId: string): Promise<LeaguePlayerProfile | null> {
    const normalizedDiscordId = String(discordId || '').trim();
    if (!normalizedDiscordId) return null;

    const profile = await this.fetchPlayer(
      `/v1/players/discord/${encodeURIComponent(normalizedDiscordId)}`,
      `discord:${normalizedDiscordId}`,
    );

    if (profile && profile.discordId.trim() !== normalizedDiscordId) {
      throw new Error('League API returned a Discord ID that does not match the lookup key');
    }

    return profile;
  }

  async getPlayerByLeagueName(leagueName: string): Promise<LeaguePlayerProfile | null> {
    const normalizedLeagueName = String(leagueName || '').trim();
    if (!normalizedLeagueName) return null;

    return this.fetchPlayer(
      `/v1/players/name/${encodeURIComponent(normalizedLeagueName)}`,
      `name:${normalizedLeagueName}`,
    );
  }

  /** Compatibility alias for MLE-specific callers during the identity migration. */
  async getPlayerByMleName(mleName: string): Promise<LeaguePlayerProfile | null> {
    return this.getPlayerByLeagueName(mleName);
  }

  async searchPlayers(query: string, limit = 25): Promise<LeaguePlayerSearchResult[]> {
    const baseUrl = trimTrailingSlash(config.leagueApi.baseUrl);
    const params = new URLSearchParams({
      q: String(query || '').trim(),
      limit: String(Math.max(1, Math.min(limit, 25))),
    });
    const response = await fetch(`${baseUrl}/v1/players/search?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(config.leagueApi.timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`League API player search failed with HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { players?: Partial<LeaguePlayerSearchResult>[] };
    if (!Array.isArray(payload.players)) return [];

    return payload.players.slice(0, 25).map((player) => {
      const leagueName = String(player.leagueName ?? player.mleName ?? '').trim();
      const mleName = String(player.mleName ?? leagueName).trim();
      return {
        tmid: String(player.tmid ?? ''),
        leagueName,
        mleName,
        tmName: String(player.tmName ?? ''),
        team: String(player.team ?? 'FA'),
        division: String(player.division ?? ''),
        rostered: Boolean(player.rostered),
      };
    });
  }

  deriveLeague(league: string, division = ''): League | null {
    return leagueConfigService.deriveLeague(league, division);
  }
}

export const leagueApiService = new LeagueApiService();
