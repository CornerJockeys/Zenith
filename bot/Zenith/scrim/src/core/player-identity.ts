import type { PlayerId } from './types.js';

export interface ResolvedPlayerIdentity {
  playerId: PlayerId;
  leagueName: string;
  discordId: string;
  division: string | null;
}

export interface PlayerIdentityResolver {
  resolveByDiscordId(discordId: string): Promise<ResolvedPlayerIdentity | null>;
}
