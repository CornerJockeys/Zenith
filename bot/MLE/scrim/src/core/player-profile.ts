import type { PlayerId } from './types.js';

export interface PlayerSearchCandidate {
  leagueName: string;
  tmName: string;
}

export interface LeaguePlayerProfile {
  playerId: PlayerId;
  accountId: string;
  leagueName: string;
  tmName: string;
  discordId: string | null;
  team: string | null;
  division: string | null;
  rostered: boolean;
  attributes: Readonly<Record<string, unknown>>;
}

export interface PlayerProfileProvider {
  getByLeagueName(leagueName: string): Promise<LeaguePlayerProfile | null>;
  search(query: string, limit?: number): Promise<PlayerSearchCandidate[]>;
}
