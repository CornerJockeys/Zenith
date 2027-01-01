import { FFA_SLOT_ORDER_POLICY_VERSION, type PlannedScrimMap, type MatchPlanRepository, type SideAssignment, type ScrimSide } from '../core/match-plan.js';
import type { DatabasePool } from './pool.js';
import { appendLifecycleEvent } from './lifecycle-outbox.js';

export class PostgresMatchPlanRepository implements MatchPlanRepository {
  constructor(private readonly pool: DatabasePool,private readonly requireRegisteredPlan=false, readonly lifecycleEventsAtomic=false) {}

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

      const ffa=policyVersion===FFA_SLOT_ORDER_POLICY_VERSION;
      if(ffa&&(!this.requireRegisteredPlan||assignments.length!==4||new Set(assignments.map(a=>a.playerId)).size!==4||assignments.map(a=>a.side).sort().join('')!=='ABCD'))throw Error('FFA requires a confirmed four-player plan');
      if(!ffa&&assignments.some(a=>a.side!=='A'&&a.side!=='B'))throw Error('Invalid team side');
      // Serialize activation/cancellation on the session row and require the
      // same acknowledged reservation, not a new map selection.
      if(this.requireRegisteredPlan){
        const lock=await client.query("SELECT id FROM scrim_sessions WHERE id=$1 AND status='checkin' FOR UPDATE",[scrimId]);
        if(lock.rowCount!==1){await client.query('ROLLBACK');return false;}
        const reservation=await client.query<{season_id:string;policy:string;registered_at:Date}>(
          "SELECT season_id,policy,registered_at FROM scrim_plan_reservations WHERE scrim_id=$1 AND plan_sha256 IS NOT NULL AND registered_at IS NOT NULL AND cancelled_at IS NULL AND plan_json->'assignments'=$2::jsonb AND plan_json->'maps'=$3::jsonb AND plan_json->>'policyVersion'=$4",
          [scrimId,JSON.stringify(assignments),JSON.stringify(maps),policyVersion]);
        if(reservation.rowCount!==1)throw Error('Scrim plan registration is not confirmed.');
        const r=reservation.rows[0]!;
        if(ffa){
          const field=await client.query<{player_id:string;queue_key:string;checked_in_at:Date|null}>("SELECT p.player_id,s.queue_key,p.checked_in_at FROM scrim_participants p JOIN scrim_sessions s ON s.id=p.scrim_id WHERE p.scrim_id=$1 ORDER BY p.slot FOR UPDATE OF p",[scrimId]);
          if(r.policy!=='development'||field.rows.length!==4||field.rows.some((p,i)=>!(r.season_id==='sandbox-weekend'&&p.queue_key==='development'||r.season_id!=='sandbox-weekend'&&p.queue_key==='pilot')||!p.checked_in_at||!assignments.some(a=>a.playerId===p.player_id&&a.side==='ABCD'[i])))throw Error('FFA field changed');
        }
        const sync=await client.query(`INSERT INTO scrim_recording_sync(scrim_id,season_id,policy,registered_at)
          VALUES($1,$2,$3,$4) ON CONFLICT(scrim_id) DO UPDATE SET registered_at=COALESCE(scrim_recording_sync.registered_at,EXCLUDED.registered_at)
          WHERE scrim_recording_sync.season_id=EXCLUDED.season_id AND scrim_recording_sync.policy=EXCLUDED.policy AND scrim_recording_sync.closed_at IS NULL RETURNING scrim_id`,
          [scrimId,r.season_id,r.policy,r.registered_at]);
        if(sync.rowCount!==1)throw Error('Scrim recording context conflict.');
      }
      const activated = await client.query<{league_id:string}>(
        `UPDATE scrim_sessions ss
         SET status = 'active', started_at = COALESCE(started_at, $2)
         WHERE ss.id = $1
           AND ss.status = 'checkin'
           AND NOT EXISTS (
             SELECT 1 FROM scrim_participants sp
             WHERE sp.scrim_id = ss.id AND sp.checked_in_at IS NULL
           )
         RETURNING ss.league_id`,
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

      if(this.requireRegisteredPlan){
        const confirmation=await client.query(`INSERT INTO scrim_activation_delivery(scrim_id,plan_sha256,started_at)
          SELECT p.scrim_id,p.plan_sha256,s.started_at FROM scrim_plan_reservations p JOIN scrim_sessions s ON s.id=p.scrim_id
          WHERE p.scrim_id=$1 AND p.plan_sha256 IS NOT NULL AND p.cancelled_at IS NULL AND s.status='active' AND s.started_at IS NOT NULL
          RETURNING scrim_id`,[scrimId]);
        if(confirmation.rowCount!==1)throw Error('Scrim activation record unavailable.');
      }
      if(this.lifecycleEventsAtomic){
        const field=await client.query<{player_id:string}>('SELECT player_id FROM scrim_participants WHERE scrim_id=$1 ORDER BY slot',[scrimId]);
        await appendLifecycleEvent(client,activated.rows[0]!.league_id,'scrim.started',scrimId,{
          playerIds:field.rows.map(p=>p.player_id),sideAssignments:assignments,sideAssignmentPolicy:policyVersion,maps,roomPlanId:null,
        },startedAt);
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
    const result = await this.pool.query<{ player_id: string; side: ScrimSide }>(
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
