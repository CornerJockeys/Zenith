import type {PrepareScrimActivation,PreparedScrimPlan} from '../core/queue-service.js';
import {createSlotOrderAssignments,SLOT_ORDER_POLICY_VERSION,createFfaSlotAssignments,FFA_SLOT_ORDER_POLICY_VERSION,type ScrimSide,type PlannedScrimMap} from '../core/match-plan.js';
import type {DatabasePool} from '../persistence/pool.js';
import type {ScrimCoordinatorClient} from './scrim-coordinator-client.js';
type RequestPlan={roomPolicy?:{kind:"room-rotation-v1";mapCount:3};configRevision?:number;sidePolicyVersion:string;participants:{tmidNumber:number;discordUserId:string;side:ScrimSide}[];maps:{order:number;key:string;uid:string}[]};
type Reservation=PreparedScrimPlan&{request:RequestPlan};
type Row={scrim_id:string;season_id:string;queue_key:string;policy:'development';plan_json:Reservation;plan_sha256:string|null;attempts:number};
export class PostgresScrimActivation{
 constructor(private readonly pool:DatabasePool,private readonly coordinator:Pick<ScrimCoordinatorClient,'registerPlan'|'cancelPlan'>,private readonly leagueId:string,private readonly seasonId:string,private readonly ffa=false,private readonly readFfaConfig?:()=>Promise<{revision:number;maps:PlannedScrimMap[]}>,private readonly roomPilot=false){if(ffa&&!roomPilot&&(seasonId!=='sandbox-weekend'||!readFfaConfig)||roomPilot&&(!ffa||seasonId==='sandbox-weekend'))throw Error('FFA requires isolated testing season');}
 prepare:PrepareScrimActivation=async(session,selectMaps)=>{
  if(session.leagueId!==this.leagueId||!this.seasonId)throw Error('Scrim plan registration is not configured.');
  // Persist before performing any network operation. A lost response can
  // never cause new maps to be selected for the same session.
  const client=await this.pool.connect();
  let row:Row;
  try{
   await client.query('BEGIN');
   const current=await client.query<{league_id:string;queue_key:string}>("SELECT league_id,queue_key FROM scrim_sessions WHERE id=$1 AND status='checkin' FOR UPDATE",[session.id]);
   if(current.rowCount!==1){await client.query('ROLLBACK');return null;}
   if(current.rows[0]!.league_id!==this.leagueId||current.rows[0]!.queue_key!==session.queueKey)throw Error('Scrim plan scope changed.');
   const field=await client.query<{player_id:string;discord_user_id:string;slot:number;checked_in_at:Date|null}>("SELECT player_id,discord_user_id,slot,checked_in_at FROM scrim_participants WHERE scrim_id=$1 ORDER BY slot FOR UPDATE",[session.id]);
   if(field.rows.length<2||field.rows.length>64||field.rows.some(p=>!p.checked_in_at))throw Error('Scrim field is not ready.');
   const participants=field.rows.map(p=>({playerId:p.player_id,discordUserId:p.discord_user_id,slot:p.slot,checkedInAt:p.checked_in_at}));
   if(this.ffa&&session.queueKey!==(this.roomPilot?'pilot':'development'))throw Error('FFA requires isolated development queue');
   const assignments=this.ffa?createFfaSlotAssignments({...session,participants}):createSlotOrderAssignments({...session,participants});
   const policyVersion=this.ffa?FFA_SLOT_ORDER_POLICY_VERSION:SLOT_ORDER_POLICY_VERSION;
   const ids=participants.map(p=>{
    if(!/^TM[1-9]\d*$/.test(p.playerId)||!Number.isSafeInteger(Number(p.playerId.slice(2))))throw Error('Scrim player identity is not confirmed.');
    return {tmidNumber:Number(p.playerId.slice(2)),discordUserId:p.discordUserId,side:assignments.find(a=>a.playerId===p.playerId)!.side};
   });
   const existing=await client.query<Row>('SELECT * FROM scrim_plan_reservations WHERE scrim_id=$1',[session.id]);
   if(existing.rows[0]){
    row=existing.rows[0];
    if(row.season_id!==this.seasonId||row.queue_key!==session.queueKey||row.plan_json.policyVersion!==policyVersion||JSON.stringify(row.plan_json.request.participants.map(p=>[p.tmidNumber,p.discordUserId,p.side]))!==JSON.stringify(ids.map(p=>[p.tmidNumber,p.discordUserId,p.side])))throw Error('Scrim reservation context changed.');
   }else{
    const config=this.ffa&&!this.roomPilot?await this.readFfaConfig!():null;
    if(config&&(!Number.isSafeInteger(config.revision)||config.revision<1))throw Error('FFA configuration unavailable');
    const maps=config?config.maps:await selectMaps();
    if((!this.roomPilot&&maps.length<1)||maps.length>32||this.roomPilot&&maps.length!==0)throw Error('Scrim map plan is unavailable.');
    const plan:Reservation={assignments,maps,policyVersion,request:{sidePolicyVersion:policyVersion,participants:ids,maps:maps.map(({order,key,uid})=>({order,key,uid})),...(config?{configRevision:config.revision}:{}),...(this.roomPilot?{roomPolicy:{kind:'room-rotation-v1' as const,mapCount:3 as const}}:{})}};
    const saved=await client.query<Row>("INSERT INTO scrim_plan_reservations(scrim_id,season_id,queue_key,policy,plan_json) VALUES($1,$2,$3,'development',$4::jsonb) RETURNING *",[session.id,this.seasonId,session.queueKey,JSON.stringify(plan)]);
    row=saved.rows[0]!;
   }
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  // A concurrent cancellation may win while the network request is in
  // flight; it cannot activate the local session and a durable cancellation
  // sweep tombstones the remote ID even when no registration exists yet.
  const plan=row.plan_json;
  const sha=await this.coordinator.registerPlan(session.id,{seasonId:row.season_id,queueKey:row.queue_key,policy:row.policy,participantTmids:plan.request.participants.map(p=>p.tmidNumber),plan:plan.request});
  const ack=await this.pool.query("UPDATE scrim_plan_reservations SET plan_sha256=$2,registered_at=COALESCE(registered_at,now()) WHERE scrim_id=$1 AND (plan_sha256 IS NULL OR plan_sha256=$2) AND cancelled_at IS NULL RETURNING scrim_id",[session.id,sha]);
  if(ack.rowCount!==1)throw Error('Scrim reservation acknowledgment conflict.');
  return {assignments:plan.assignments,maps:plan.maps,policyVersion:plan.policyVersion};
 };
 async sweepCancelled():Promise<void>{
  const due=await this.pool.query<Row>(`SELECT p.* FROM scrim_plan_reservations p JOIN scrim_sessions s ON s.id=p.scrim_id
   WHERE s.league_id=$1 AND s.status='cancelled' AND p.cancelled_at IS NULL AND p.next_attempt_at<=now()
   ORDER BY p.next_attempt_at,p.scrim_id LIMIT 10`,[this.leagueId]);
  for(const row of due.rows){
   try{
    await this.coordinator.cancelPlan(row.scrim_id,{seasonId:row.season_id,queueKey:row.queue_key,policy:row.policy});
    await this.pool.query('UPDATE scrim_plan_reservations SET cancelled_at=COALESCE(cancelled_at,now()),last_error=NULL WHERE scrim_id=$1',[row.scrim_id]);
   }catch{
    const delay=Math.min(3600,30*2**Math.min(row.attempts,7));
    await this.pool.query("UPDATE scrim_plan_reservations SET attempts=attempts+1,next_attempt_at=now()+($2*interval '1 second'),last_error='cancellation_deferred' WHERE scrim_id=$1 AND cancelled_at IS NULL",[row.scrim_id,delay]);
   }
  }
 }
}
