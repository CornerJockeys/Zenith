import { randomUUID } from 'crypto';
import { db, tableName } from '../db/index.js';
import type { Map, Scrim } from '../types.js';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { leagueConfigService } from './league-config.service.js';

export class CasualScrimService {
  private readonly scrimsTable = tableName('scrims');
  private readonly scrimPlayersTable = tableName('scrim_players');
  private readonly scrimMapsTable = tableName('scrim_maps');

  async create(playerIds: number[], maps: Map[]): Promise<Scrim> {
    if (!leagueConfigService.isCasualEnabled()) {
      throw new Error('Casual scrims are not enabled for this league');
    }

    const queueSize = leagueConfigService.getQueueSize();
    if (playerIds.length !== queueSize) {
      throw new Error(`Casual scrim must have exactly ${queueSize} players`);
    }

    const casualQueueKey = leagueConfigService.getCasualQueueKey();
    const uidPrefix = casualQueueKey.toUpperCase().replace(/[^A-Z0-9]+/g, '-') || 'CASUAL';

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      const scrimUid = `${uidPrefix}-${randomUUID()}`;
      const checkinDeadline = new Date(Date.now() + config.queue.checkInTimeout * 1000);

      const scrimResult = await client.query<Scrim>(
        `INSERT INTO ${this.scrimsTable}
          (scrim_uid, league, status, match_type, created_at, checkin_deadline)
         VALUES ($1, $2, 'checking_in', 'CASUAL', NOW(), $3)
         RETURNING *`,
        [scrimUid, casualQueueKey, checkinDeadline],
      );
      const scrim = scrimResult.rows[0];

      for (const playerId of playerIds) {
        await client.query(
          `INSERT INTO ${this.scrimPlayersTable} (scrim_id, player_id, checked_in)
           VALUES ($1, $2, FALSE)`,
          [scrim.id, playerId],
        );
      }

      for (let index = 0; index < maps.length; index++) {
        await client.query(
          `INSERT INTO ${this.scrimMapsTable} (scrim_id, map_id, map_order)
           VALUES ($1, $2, $3)`,
          [scrim.id, maps[index].id, index + 1],
        );
      }

      await client.query('COMMIT');

      logger.info('Casual scrim created', {
        scrimId: scrim.id,
        scrimUid,
        casualQueueKey,
        playerIds,
        mapIds: maps.map((map) => map.id),
      });

      return scrim;
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Error creating Casual scrim', { playerIds, error });
      throw error;
    } finally {
      client.release();
    }
  }
}

export const casualScrimService = new CasualScrimService();
