import type {DatabasePool} from '../persistence/pool.js';
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const clean=(x:unknown,n:number):x is string=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x);
type Review={leagueId:string;planId:string;requestId:string;expectedJournalId:string;operatorId:string;reason:string;confirm:true;workersQuiesced:true;authorizedScope?:{scrimId:string;scopeToken:string;expiresAt:number}};
type Row={plan_id:string;league_id:string;request_id:string;expected_journal_id:string;operator_id:string;reason:string;provider_api_room_id:string|null;provider_internal_room_id:string|null;reviewed_at:Date};
const result=(r:Row)=>({planId:r.plan_id,leagueId:r.league_id,requestId:r.request_id,expectedJournalId:r.expected_journal_id,operatorId:r.operator_id,reason:r.reason,activityId:r.provider_api_room_id,internalRoomId:r.provider_internal_room_id,reviewedAt:r.reviewed_at,disposition:'uncertain' as const,recoveryPossible:!!r.provider_api_room_id,createAllowed:false});
// Trusted operations service only. Operator identity and actual worker shutdown
// must be established by the calling control plane, not inferred from elapsed time.
export class RoomInterruptionReview {
 constructor(private readonly pool:DatabasePool){}
 async inspect(leagueId:string,planId:string){
  if(!key(leagueId)||!key(planId))throw Error('invalid_room_interruption_scope');
  const q=await this.pool.query(`SELECT p.plan_id,p.league_id,p.status,p.provider,p.provider_api_room_id,p.provider_internal_room_id,j.journal_id,j.recorded_at,j.origin
   FROM room_provisioning_plans p JOIN LATERAL(SELECT journal_id,recorded_at,origin FROM room_execution_journal WHERE plan_id=p.plan_id ORDER BY journal_id DESC LIMIT 1) j ON true
   WHERE p.league_id=$1 AND p.plan_id=$2`,[leagueId,planId]);
  return q.rows[0]??null;
 }
 async markInterrupted(i:Review){
  if(!i||i.confirm!==true||i.workersQuiesced!==true||!key(i.leagueId)||!key(i.planId)||!key(i.requestId)||!key(i.operatorId)||!clean(i.reason,500)||typeof i.expectedJournalId!=='string'||!(/^[1-9][0-9]{0,18}$/).test(i.expectedJournalId))throw Error('invalid_room_interruption_review');
  const client=await this.pool.connect();
  try{
   await client.query('BEGIN');
   const lock=await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended('zenith-room:'||$1::text,0)) AS acquired",[i.planId]);
   if(lock.rows[0]?.acquired!==true)throw Error('room_execution_busy');
   const p=await client.query("SELECT status,provider_api_room_id,provider_internal_room_id FROM room_provisioning_plans WHERE league_id=$1 AND plan_id=$2 FOR UPDATE",[i.leagueId,i.planId]);
   if(i.authorizedScope){
    const a=i.authorizedScope;
    if(!key(a.scrimId)||!(/^[a-f0-9]{64}$/).test(a.scopeToken)||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=Math.floor(Date.now()/1000))throw Error('room_interruption_authorization_expired');
    const scope=await client.query("SELECT 1 FROM room_provisioning_plans p JOIN scrim_sessions s ON s.id=p.aggregate_id AND s.league_id=p.league_id JOIN scrim_plan_reservations r ON r.scrim_id=s.id WHERE p.league_id=$1 AND p.plan_id=$2 AND p.purpose='scrim' AND s.id=$3 AND r.plan_sha256=$4 AND r.registered_at IS NOT NULL AND r.cancelled_at IS NULL",[i.leagueId,i.planId,a.scrimId,a.scopeToken]);
    if(scope.rowCount!==1)throw Error('room_interruption_authorization_scope_changed');
   }
   const previous=await client.query<Row>("SELECT * FROM room_interruption_reviews WHERE league_id=$1 AND request_id=$2",[i.leagueId,i.requestId]);
   if(previous.rows[0]){
    const old=previous.rows[0];if(old.plan_id!==i.planId||old.expected_journal_id!==i.expectedJournalId||old.operator_id!==i.operatorId||old.reason!==i.reason)throw Error('room_interruption_request_conflict');
    await client.query('COMMIT');return result(old);
   }
   if(p.rows[0]?.status!=='provisioning')throw Error('room_interruption_context_changed');
   const review=await client.query<Row>(`INSERT INTO room_interruption_reviews(plan_id,league_id,request_id,expected_journal_id,operator_id,reason,provider_api_room_id,provider_internal_room_id,reviewed_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()) RETURNING *`,[i.planId,i.leagueId,i.requestId,i.expectedJournalId,i.operatorId,i.reason,p.rows[0].provider_api_room_id,p.rows[0].provider_internal_room_id]);
   const changed=await client.query("UPDATE room_provisioning_plans SET status='uncertain',updated_at=now() WHERE plan_id=$1 AND league_id=$2 AND status='provisioning'",[i.planId,i.leagueId]);
   if(changed.rowCount!==1)throw Error('room_interruption_context_changed');
   await client.query('COMMIT');return result(review.rows[0]!);
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }
}
