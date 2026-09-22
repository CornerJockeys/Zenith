import type { MapHistoryRepository, MapPlayCount } from '../core/map-selection.js';
import type { LeagueId, PlayerId } from '../core/types.js';
import type { DatabasePool } from './pool.js';

export class PostgresMapHistoryRepository implements MapHistoryRepository {
  constructor(private readonly pool: DatabasePool) {}

  async getPlayCounts(
    leagueId: LeagueId,
    playerIds: PlayerId[],
    mapKeys: string[],
    since: Date,
  ): Promise<MapPlayCount[]> {
    if (playerIds.length === 0 || mapKeys.length === 0) return [];

    const result = await this.pool.query<{ map_key: string; play_count: string }>(
      `SELECT sm.map_key, COUNT(*)::text AS play_count
       FROM scrim_maps sm
       JOIN scrim_sessions ss ON ss.id = sm.scrim_id
       JOIN scrim_participants sp ON sp.scrim_id = ss.id
       WHERE ss.league_id = $1
         AND ss.status = 'verified'
         AND ss.completed_at >= $4
         AND sp.player_id = ANY($2::text[])
         AND sm.map_key = ANY($3::text[])
       GROUP BY sm.map_key`,
      [leagueId, playerIds, mapKeys, since],
    );

    return result.rows.map((row) => ({
      mapKey: row.map_key,
      playCount: Number(row.play_count),
    }));
  }
}
