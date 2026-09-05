import type { PlannedScrimMap, MatchPlanRepository, SideAssignment } from '../core/match-plan.js';
import type { DatabasePool } from './pool.js';

export class PostgresMatchPlanRepository implements MatchPlanRepository {
  constructor(private readonly pool: DatabasePool) {}

  async activateWithPlan(
    scrimId: string,
    assignments: SideAssignment[],
    maps: PlannedScrimMap[],
    policyVersion: string,
    startedAt: Date,
  ): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const activated = await client.query(
        `UPDATE scrim_sessions ss
         SET status = 'active', started_at = COALESCE(started_at, $2)
         WHERE ss.id = $1
           AND ss.status = 'checkin'
           AND NOT EXISTS (
             SELECT 1 FROM scrim_participants sp
             WHERE sp.scrim_id = ss.id AND sp.checked_in_at IS NULL
           )
         RETURNING ss.id`,
        [scrimId, startedAt],
      );

      if (activated.rowCount !== 1) {
        await client.query('ROLLBACK');
        return false;
      }

      for (const assignment of assignments) {
        await client.query(
          `INSERT INTO scrim_side_assignments
            (scrim_id, player_id, side, policy_version, assigned_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [scrimId, assignment.playerId, assignment.side, policyVersion, startedAt],
        );
      }

      for (const map of maps) {
        await client.query(
          `INSERT INTO scrim_maps
            (scrim_id, map_index, map_key, map_uid, map_name, status)
           VALUES ($1, $2, $3, $4, $5, 'planned')`,
          [scrimId, map.order - 1, map.key, map.uid, map.name],
        );
      }

      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listSideAssignments(scrimId: string): Promise<SideAssignment[]> {
    const result = await this.pool.query<{ player_id: string; side: 'A' | 'B' }>(
      `SELECT player_id, side
       FROM scrim_side_assignments
       WHERE scrim_id = $1
       ORDER BY side ASC, player_id ASC`,
      [scrimId],
    );

    return result.rows.map((row) => ({ playerId: row.player_id, side: row.side }));
  }

  async listPlannedMaps(scrimId: string): Promise<PlannedScrimMap[]> {
    const result = await this.pool.query<{
      map_index: number;
      map_key: string;
      map_uid: string;
      map_name: string;
    }>(
      `SELECT map_index, map_key, map_uid, map_name
       FROM scrim_maps
       WHERE scrim_id = $1
       ORDER BY map_index ASC`,
      [scrimId],
    );

    return result.rows.map((row) => ({
      order: row.map_index + 1,
      key: row.map_key,
      uid: row.map_uid,
      name: row.map_name,
    }));
  }
}
