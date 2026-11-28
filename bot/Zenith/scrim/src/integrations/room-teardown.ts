import type {ProvisionedRoom,RoomProvisioner} from '@tm-league/room-provisioning';
import type {DatabasePool} from '../persistence/pool.js';
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const clean=(x:unknown):x is string=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=500&&!/[\u0000-\u001f\u007f]/.test(x);
type Input={leagueId:string;planId:string;requestId:string;expectedJournalId:string;operatorId:string;reason:string;confirm:true;sessionEnded:true};
type Attempt={plan_id:string;league_id:string;session_id:string;request_id:string;operator_id:string;reason:string;provider_api_room_id:string;provider_internal_room_id:string;club_id:number;expected_journal_id:string};
const identity=(a:Attempt):ProvisionedRoom=>({provider:'nadeo-club',clubId:a.club_id,apiRoomId:a.provider_api_room_id,internalRoomId:a.provider_internal_room_id,name:'',source:'automatic'});
// Trusted operations service only. Caller must authenticate operator and
// establish session termination. No automatic provider writes or retries.
export class RoomTeardown {
 constructor(private readonly pool:DatabasePool,private readonly provider:RoomProvisioner){}
 private async claim(i:Input):Promise<{attempt:Attempt;fresh:boolean}>{
  if(!i||i.confirm!==true||i.sessionEnded!==true||!key(i.leagueId)||!key(i.planId)||!key(i.requestId)||!key(i.operatorId)||!clean(i.reason)||typeof i.expectedJournalId!=='string'||!(/^[1-9][0-9]{0,18}$/).test(i.expectedJournalId))throw Error('invalid_room_teardown');
  const c=await this.pool.connect();
  try{
   await c.query('BEGIN');
   const p=await c.query(`SELECT p.*,s.status AS session_status,j.journal_id,j.origin FROM room_provisioning_plans p
    JOIN scrim_sessions s ON s.id=p.aggregate_id AND s.league_id=p.league_id
    JOIN LATERAL(SELECT journal_id,origin FROM room_execution_journal WHERE plan_id=p.plan_id ORDER BY journal_id DESC LIMIT 1) j ON true
    WHERE p.plan_id=$1 AND p.league_id=$2 AND p.purpose='scrim' FOR UPDATE OF p,s`,[i.planId,i.leagueId]);
   const old=await c.query<Attempt>('SELECT * FROM room_teardown_attempts WHERE plan_id=$1',[i.planId]);
   if(old.rows[0]){
    const a=old.rows[0];if(a.league_id!==i.leagueId||a.request_id!==i.requestId||a.operator_id!==i.operatorId||a.reason!==i.reason||a.expected_journal_id!==i.expectedJournalId)throw Error('room_teardown_request_conflict');
    await c.query('COMMIT');return {attempt:a,fresh:false};
   }
   const r=p.rows[0],club=r?.plan_json?.clubId;
   if(!r||!['submitted','verified'].includes(r.session_status)||!['ready','active','completed'].includes(r.status)||r.journal_id!==i.expectedJournalId||r.origin!=='transition'||r.provider!=='nadeo-club'||!r.provider_api_room_id||!r.provider_internal_room_id||!Number.isSafeInteger(club)||club<1)throw Error('room_teardown_context_changed');
   // Ambiguous shared provider IDs cannot authorize a provider write.
   const conflicts=await c.query(`SELECT 1 FROM room_provisioning_plans WHERE plan_id<>$1 AND provider='nadeo-club' AND status<>'deactivated' AND plan_json->>'clubId'=$2 AND (provider_api_room_id=$3 OR provider_internal_room_id=$4) LIMIT 1`,[i.planId,String(club),r.provider_api_room_id,r.provider_internal_room_id]);
   if(conflicts.rowCount)throw Error('room_teardown_identity_conflict');
   const saved=await c.query<Attempt>(`INSERT INTO room_teardown_attempts(plan_id,league_id,session_id,request_id,operator_id,reason,provider_api_room_id,provider_internal_room_id,club_id,expected_journal_id,claimed_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()) RETURNING *`,[i.planId,i.leagueId,r.aggregate_id,i.requestId,i.operatorId,i.reason,r.provider_api_room_id,r.provider_internal_room_id,club,i.expectedJournalId]);
   // Revoke locally stored join delivery at claim time, even if the worker crashes next.
   await c.query('UPDATE room_provisioning_plans SET join_link=NULL WHERE plan_id=$1 AND league_id=$2',[i.planId,i.leagueId]);
   await c.query('COMMIT');return {attempt:saved.rows[0]!,fresh:true};
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }
 private async observe(a:Attempt,closed:boolean,operator:string,reason:string){
  const c=await this.pool.connect();
  try{
   await c.query('BEGIN');
   const p=await c.query('SELECT status,provider_api_room_id,provider_internal_room_id FROM room_provisioning_plans WHERE plan_id=$1 AND league_id=$2 FOR UPDATE',[a.plan_id,a.league_id]);
   const r=p.rows[0];if(!r||r.provider_api_room_id!==a.provider_api_room_id||r.provider_internal_room_id!==a.provider_internal_room_id)throw Error('room_teardown_context_changed');
   const prior=await c.query("SELECT 1 FROM room_teardown_observations WHERE plan_id=$1 AND state='confirmed_inactive'",[a.plan_id]);
   if(prior.rowCount){await c.query('COMMIT');return 'confirmed_inactive' as const;}
   if(!['ready','active','completed'].includes(r.status))throw Error('room_teardown_context_changed');
   if(closed){
    const changed=await c.query("UPDATE room_provisioning_plans SET status='deactivated',join_link=NULL,updated_at=now() WHERE plan_id=$1 AND league_id=$2 AND status IN ('ready','active','completed')",[a.plan_id,a.league_id]);
    if(changed.rowCount!==1)throw Error('room_teardown_context_changed');
   }else{
    await c.query("UPDATE room_provisioning_plans SET join_link=NULL,updated_at=now() WHERE plan_id=$1 AND league_id=$2",[a.plan_id,a.league_id]);
   }
   const state=closed?'confirmed_inactive':'uncertain';
   await c.query('INSERT INTO room_teardown_observations(plan_id,state,operator_id,reason,observed_at) VALUES($1,$2,$3,$4,now())',[a.plan_id,state,operator,reason]);
   await c.query('COMMIT');return state;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }
 async deactivate(i:Input){
  if(!this.provider.deactivateConfirmed)throw Error('room_teardown_provider_unavailable');
  const {attempt:a,fresh}=await this.claim(i);
  if(!fresh)return {state:'already_claimed',providerWriteAllowed:false};
  let closed=false;try{await this.provider.deactivateConfirmed(identity(a));closed=true;}catch{/* ambiguous: do not retry write */}
  return {state:await this.observe(a,closed,i.operatorId,i.reason),providerWriteAllowed:false};
 }
 async reconcile(i:{leagueId:string;planId:string;operatorId:string;reason:string;confirm:true;workersQuiesced:true}){
  if(i.confirm!==true||i.workersQuiesced!==true||!key(i.leagueId)||!key(i.planId)||!key(i.operatorId)||!clean(i.reason)||!this.provider.readActivityState)throw Error('invalid_room_teardown_reconciliation');
  const q=await this.pool.query<Attempt>('SELECT * FROM room_teardown_attempts WHERE league_id=$1 AND plan_id=$2',[i.leagueId,i.planId]);
  const a=q.rows[0];if(!a)throw Error('room_teardown_not_claimed');
  let closed=false;try{closed=await this.provider.readActivityState(identity(a))==='inactive';}catch{/* unknown */}
  return {state:await this.observe(a,closed,i.operatorId,i.reason),providerWriteAllowed:false};
 }
}
