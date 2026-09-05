import { db, tableName } from '../db/index.js';
import { Player, League } from '../types.js';
import { logger } from '../utils/logger.js';
import { leagueIntegrationService } from './league-integration.service.js';

export class PlayerService {
  private readonly playersTable = tableName('players');

  /** Get a player by Discord ID. */
  async getByDiscordId(discordId: string): Promise<Player | null> {
    try {
      const result = await db.query<Player>(
        `SELECT * FROM ${this.playersTable} WHERE discord_id = $1`,
        [discordId],
      );
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error getting player by Discord ID:', { discordId, error });
      throw error;
    }
  }

  /** Get a player by internal ID. */
  async getById(id: number): Promise<Player | null> {
    try {
      const result = await db.query<Player>(
        `SELECT * FROM ${this.playersTable} WHERE id = $1`,
        [id],
      );
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error getting player by ID:', { id, error });
      throw error;
    }
  }

  /** Get multiple players by their IDs. */
  async getByIds(ids: number[]): Promise<Player[]> {
    if (ids.length === 0) return [];

    try {
      const result = await db.query<Player>(
        `SELECT * FROM ${this.playersTable} WHERE id = ANY($1)`,
        [ids],
      );
      return result.rows;
    } catch (error) {
      logger.error('Error getting players by IDs:', { ids, error });
      throw error;
    }
  }

  /** Check if a player exists in the database. */
  async exists(discordId: string): Promise<boolean> {
    try {
      const result = await db.query<{ exists: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM ${this.playersTable} WHERE discord_id = $1)`,
        [discordId],
      );
      return result.rows[0]?.exists || false;
    } catch (error) {
      logger.error('Error checking player existence:', { discordId, error });
      throw error;
    }
  }

  /** Get all players in a specific league. */
  async getByLeague(league: League): Promise<Player[]> {
    try {
      const result = await db.query<Player>(
        `SELECT * FROM ${this.playersTable} WHERE league = $1`,
        [league],
      );
      return result.rows;
    } catch (error) {
      logger.error('Error getting players by league:', { league, error });
      throw error;
    }
  }

  /** Update player's league. */
  async updateLeague(playerId: number, league: League): Promise<void> {
    try {
      await db.query(
        `UPDATE ${this.playersTable} SET league = $1, updated_at = NOW() WHERE id = $2`,
        [league, playerId],
      );
      logger.info('Player league updated', { playerId, league });
    } catch (error) {
      logger.error('Error updating player league:', { playerId, league, error });
      throw error;
    }
  }

  async validateLeagueIntegrationIdentity(discordId: string): Promise<boolean> {
    try {
      const profile = await leagueIntegrationService.resolvePlayerByDiscordId(discordId);
      return profile !== null;
    } catch (error) {
      logger.error('Error validating league integration identity:', { discordId, error });
      throw error;
    }
  }

  async syncPlayerFromLeagueIntegration(
    discordId: string,
    discordUsername: string,
  ): Promise<Player | null> {
    const profile = await leagueIntegrationService.resolvePlayerByDiscordId(discordId);
    if (!profile) return null;

    try {
      const existing = await this.getByDiscordId(discordId);

      // The current schema still carries the historical Sprocket column names.
      // Treat them as persistence compatibility fields until the final DB migration;
      // core services consume providerPlayerId/providerMemberId instead.
      if (existing) {
        const result = await db.query<Player>(
          `UPDATE ${this.playersTable}
           SET discord_username = $2,
               league = $3,
               sprocket_player_id = $4,
               member_id = $5,
               platform_account_ids = $6,
               updated_at = NOW()
           WHERE discord_id = $1
           RETURNING *`,
          [
            discordId,
            discordUsername,
            profile.league,
            profile.providerPlayerId,
            profile.providerMemberId,
            profile.platformAccountIds,
          ],
        );
        return result.rows[0] || existing;
      }

      const result = await db.query<Player>(
        `INSERT INTO ${this.playersTable} (
           discord_id,
           discord_username,
           league,
           sprocket_player_id,
           member_id,
           platform_account_ids
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          discordId,
          discordUsername,
          profile.league,
          profile.providerPlayerId,
          profile.providerMemberId,
          profile.platformAccountIds,
        ],
      );
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error syncing player from league integration:', {
        discordId,
        discordUsername,
        provider: profile.provider,
        error,
      });
      throw error;
    }
  }

  /**
   * Upsert a player resolved through the league API into the bot's local state.
   * Discord ID is the identity key. Discord username is display-only.
   * Existing provider linkage is deliberately preserved when fallback is used.
   */
  async syncPlayerFromLeagueApi(
    discordId: string,
    discordUsername: string,
    accountId: string,
    league: League,
  ): Promise<Player | null> {
    try {
      const existing = await this.getByDiscordId(discordId);
      const platformAccountIds = Array.from(
        new Set([...(existing?.platform_account_ids ?? []), accountId]),
      );

      if (existing) {
        const result = await db.query<Player>(
          `UPDATE ${this.playersTable}
           SET discord_username = $2,
               league = $3,
               platform_account_ids = $4,
               updated_at = NOW()
           WHERE discord_id = $1
           RETURNING *`,
          [discordId, discordUsername, league, platformAccountIds],
        );
        return result.rows[0] || existing;
      }

      const result = await db.query<Player>(
        `INSERT INTO ${this.playersTable} (
           discord_id,
           discord_username,
           league,
           platform_account_ids
         )
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [discordId, discordUsername, league, [accountId]],
      );
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Error syncing player from league API:', {
        discordId,
        accountId,
        error,
      });
      throw error;
    }
  }

  /** Legacy MLE/Sprocket compatibility aliases. */
  async validateSprocketIdentity(discordId: string): Promise<boolean> {
    return this.validateLeagueIntegrationIdentity(discordId);
  }

  async syncPlayerFromSprocket(
    discordId: string,
    discordUsername: string,
  ): Promise<Player | null> {
    return this.syncPlayerFromLeagueIntegration(discordId, discordUsername);
  }
}

export const playerService = new PlayerService();
