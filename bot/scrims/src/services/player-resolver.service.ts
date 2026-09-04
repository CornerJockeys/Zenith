import type { Player } from '../types.js';
import { logger } from '../utils/logger.js';
import { leagueApiService } from './league-api.service.js';
import { playerService } from './player.service.js';

export type PlayerResolutionSource = 'sprocket' | 'league-api';

export interface PlayerResolution {
  player: Player;
  source: PlayerResolutionSource;
}

/**
 * Resolve the Discord user who invoked a bot action into the local Player shape
 * consumed by queue/scrim logic.
 *
 * Discord ID is the only identity key. `displayName` is presentation metadata
 * from Discord and is never used to find or match a player.
 */
export class PlayerResolverService {
  async resolvePlayer(
    discordId: string,
    displayName: string,
  ): Promise<PlayerResolution | null> {
    const normalizedDiscordId = String(discordId || '').trim();
    if (!normalizedDiscordId) {
      logger.warn('Player resolution rejected because Discord ID was empty');
      return null;
    }

    // Preferred path: preserve the bot's existing Sprocket/MLEDB integration.
    // If no usable Trackmania identity is available there, fall back to the league API.
    try {
      const sprocketPlayer = await playerService.syncPlayerFromSprocket(
        normalizedDiscordId,
        displayName,
      );

      if (sprocketPlayer) {
        return {
          player: sprocketPlayer,
          source: 'sprocket',
        };
      }
    } catch (error) {
      logger.warn('Sprocket player resolution failed; trying league API fallback', {
        discordId: normalizedDiscordId,
        error,
      });
    }

    let profile;
    try {
      profile = await leagueApiService.getPlayerByDiscordId(normalizedDiscordId);
    } catch (error) {
      logger.error('League API fallback player resolution failed', {
        discordId: normalizedDiscordId,
        error,
      });
      return null;
    }

    if (!profile) {
      return null;
    }

    const league = leagueApiService.deriveLeague(profile.league, profile.division);
    if (!league) {
      logger.warn('League API player has unsupported configured division', {
        discordId: normalizedDiscordId,
        league: profile.league,
        division: profile.division,
      });
      return null;
    }

    const player = await playerService.syncPlayerFromLeagueApi(
      normalizedDiscordId,
      displayName,
      profile.accountId,
      league,
    );

    if (!player) {
      return null;
    }

    logger.info('Player resolved through league API fallback', {
      discordId: normalizedDiscordId,
      accountId: profile.accountId,
      league,
    });

    return {
      player,
      source: 'league-api',
    };
  }
}

export const playerResolverService = new PlayerResolverService();
