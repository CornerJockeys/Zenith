import type { DatabasePool } from '../persistence/pool.js';

export interface RecordingSyncOptions {
  apiBaseUrl: string;
  token: string;
  seasonId: string;
  leagueId: string;
}

// Beta integration deliberately defaults to development; never implicitly award competitive credit.
export class RecordingIntakeSync {
  private running = false;
  private readonly base: URL;
  constructor(private readonly pool: DatabasePool, private readonly options: RecordingSyncOptions) {
    this.base = new URL(options.apiBaseUrl);
    if (this.base.protocol !== 'https:' || this.base.username || this.base.password || options.token.length < 32)
      throw new Error('Invalid recording coordinator configuration');
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(options.seasonId)) throw new Error('Invalid recording season');
  }
  async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Persist the context once. Reconcile from authoritative session rows rather than
      // relying on an outbox event emitted after a separate transaction.
      await this.pool.query(
        `INSERT INTO scrim_recording_sync(scrim_id,season_id,policy)
         SELECT id,$2,'development' FROM scrim_sessions
         WHERE league_id=$1 AND started_at IS NOT NULL AND status IN ('active','submitted','verified')
           AND NOT EXISTS(SELECT 1 FROM scrim_plan_reservations p WHERE p.scrim_id=scrim_sessions.id)
         ON CONFLICT(scrim_id) DO NOTHING`, [this.options.leagueId,this.options.seasonId]);
      const due = await this.pool.query<{scrim_id:string;season_id:string;policy:string;queue_key:string;status:string;registered_at:Date|null;attempts:number;player_ids:string[];plan_sha256:string|null;activation_started_at:Date|null;activation_confirmed_at:Date|null}>(
        `SELECT r.scrim_id,r.season_id,r.policy,r.registered_at,r.attempts,s.queue_key,s.status,p.plan_sha256,a.started_at AS activation_started_at,a.confirmed_at AS activation_confirmed_at,
          ARRAY(SELECT p.player_id FROM scrim_participants p WHERE p.scrim_id=s.id ORDER BY p.slot) AS player_ids
         FROM scrim_recording_sync r JOIN scrim_sessions s ON s.id=r.scrim_id
         LEFT JOIN scrim_plan_reservations p ON p.scrim_id=s.id
         LEFT JOIN scrim_activation_delivery a ON a.scrim_id=s.id AND a.plan_sha256=p.plan_sha256
         WHERE s.league_id=$1 AND r.next_attempt_at<=now() AND s.status IN ('active','submitted','verified')
           AND (r.registered_at IS NULL OR (p.scrim_id IS NOT NULL AND a.confirmed_at IS NULL) OR (r.closed_at IS NULL AND s.status IN ('submitted','verified')))
           AND NOT EXISTS(SELECT 1 FROM scrim_plan_reservations p WHERE p.scrim_id=s.id AND (r.registered_at IS NULL OR p.plan_sha256 IS NULL OR p.cancelled_at IS NOT NULL))
         ORDER BY r.next_attempt_at,r.scrim_id LIMIT 20`, [this.options.leagueId]);
      for (const row of due.rows) {
        try {
          if (!row.registered_at) {
            const tmids = row.player_ids.map(id => {
              if (!/^TM[1-9]\d*$/.test(id)) throw new Error('invalid_player_identity');
              const n=Number(id.slice(2));
              if (!Number.isSafeInteger(n)) throw new Error('invalid_player_identity');
              return n;
            });
            await this.send(row.scrim_id,'register',{seasonId:row.season_id,policy:row.policy,queueKey:row.queue_key,participantTmids:tmids});
            await this.pool.query('UPDATE scrim_recording_sync SET registered_at=COALESCE(registered_at,now()),attempts=0,last_error=NULL,next_attempt_at=now() WHERE scrim_id=$1',[row.scrim_id]);
          }
          if(row.plan_sha256&&!row.activation_confirmed_at){
            if(!row.activation_started_at)throw Error('activation_record_missing');
            const startedAt=Math.floor(row.activation_started_at.getTime()/1000);
            await this.send(row.scrim_id,'activate',{planSha256:row.plan_sha256,startedAt});
            const ack=await this.pool.query('UPDATE scrim_activation_delivery SET confirmed_at=COALESCE(confirmed_at,now()) WHERE scrim_id=$1 AND plan_sha256=$2 AND started_at=$3 RETURNING scrim_id',[row.scrim_id,row.plan_sha256,row.activation_started_at]);
            if(ack.rowCount!==1)throw Error('activation_ack_context_changed');
            await this.pool.query('UPDATE scrim_recording_sync SET attempts=0,last_error=NULL,next_attempt_at=now() WHERE scrim_id=$1',[row.scrim_id]);
          }
          if (row.status==='submitted'||row.status==='verified') {
            const fence=await this.pool.query<{room_plan_id:string|null;room_report_revision:number;room_request_id:string|null}>('SELECT * FROM freeze_scrim_recording_room_close($1,$2)',[this.options.leagueId,row.scrim_id]);
            const room=fence.rows[0];if(!room)throw Error('room_assignment_delivery_pending');
            await this.send(row.scrim_id,'close',{roomFence:{planId:room.room_plan_id,revision:room.room_report_revision,requestId:room.room_request_id}});
            await this.pool.query('UPDATE scrim_recording_sync SET closed_at=COALESCE(closed_at,now()),attempts=0,last_error=NULL WHERE scrim_id=$1',[row.scrim_id]);
          }
        } catch (error) {
          const waiting=error instanceof Error&&error.message==='scrim_room_pool_waiting';
          const delay=waiting?30:Math.min(3600,30*2**Math.min(row.attempts,7));
          await this.pool.query("UPDATE scrim_recording_sync SET attempts=attempts+$4,next_attempt_at=now()+($2*interval '1 second'),last_error=$3 WHERE scrim_id=$1",[row.scrim_id,delay,waiting?'room_pool_waiting':'delivery_deferred',waiting?0:1]);
        }
      }
    } finally { this.running=false; }
  }
  private async send(id:string,action:'register'|'close'|'activate',payload:object):Promise<void> {
    const url=new URL('/v1/internal/scrim-intake/'+encodeURIComponent(id)+'/'+action,this.base);
    const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+this.options.token,'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if (!response.ok) {
      if(action==='activate'&&response.status===409){
        const detail=await response.json().catch(()=>null) as {error?:string}|null;
        if(detail?.error==='scrim_room_pool_waiting')throw Error('scrim_room_pool_waiting');
      }
      throw new Error('coordinator_delivery_failed');
    }
    const result=await response.json() as {scrimId?:string;status?:string;planSha256?:string;startedAt?:number;roomFence?:{planId:string|null;revision:number;requestId:string|null}};
    if(action==='activate'){
      const expected=payload as {planSha256:string;startedAt:number};
      if(result.scrimId!==id||result.status!=='activated'||result.planSha256!==expected.planSha256||result.startedAt!==expected.startedAt)throw Error('coordinator_activation_ack_invalid');
      return;
    }
    if(action==='close'){
      const expected=(payload as {roomFence:{planId:string|null;revision:number;requestId:string|null}}).roomFence;
      if(!result.roomFence||result.roomFence.planId!==expected.planId||result.roomFence.revision!==expected.revision||result.roomFence.requestId!==expected.requestId)throw Error('coordinator_close_fence_ack_invalid');
    }
    if(result.scrimId!==id || !['collecting','closed'].includes(result.status??'') ||
      (action==='close'&&result.status!=='closed'))throw new Error('coordinator_ack_invalid');
  }
}

