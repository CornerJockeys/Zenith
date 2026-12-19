import {createHash} from 'node:crypto';
import type {RoomProvisioningPlan} from '@tm-league/room-provisioning';
import type {DatabasePool} from '../persistence/pool.js';

type State='planned'|'provisioning'|'reported_ready'|'uncertain'|'closed';
type Report={confirm:true;requestId:string;previousRequestId:string|null;expectedRevision:number;planId:string;scopeToken:string;state:State;provider:'nadeo-club';clubId:number;roomName:string;mapUids:string[];reason:string;activityId:string|null;internalRoomId:string|null;serverLogin:null;attestReadback:boolean;attestProviderClosed?:true};
type Candidate={journal_id:string;plan_id:string;league_id:string;aggregate_id:string;plan_json:RoomProvisioningPlan;plan_sha256:string;season_id:string;report_state:State;provider_api_room_id:string|null;provider_internal_room_id:string|null;report_revision:string;previous_journal_id:string|null;previous_request_id:string|null};
type Delivery={journal_id:string;league_id:string;session_id:string;season_id:string;request_id:string;report_revision:number;request_json:Report;attempts:number};
const key=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(s)&&s!=='.'&&s!=='..';
const id=(c:Candidate)=>'pg-room:'+createHash('sha256').update(JSON.stringify([c.league_id,c.plan_id,c.journal_id])).digest('hex');
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function makeReport(c:Candidate):Report{
 const p=c.plan_json,revision=Number(c.report_revision);
 if(!key(c.aggregate_id)||!key(c.plan_id)||!key(c.league_id)||!key(c.season_id)||p.planId!==c.plan_id||p.leagueId!==c.league_id||p.purpose!=='scrim'||!(/^[a-f0-9]{64}$/).test(c.plan_sha256)
 ||!Number.isSafeInteger(revision)||revision<1||revision>2147483647||!Number.isSafeInteger(p.clubId)||p.clubId<1||typeof p.roomName!=='string'||!p.roomName.trim()||p.roomName.length>20
 ||!Array.isArray(p.maps)||p.maps.length<1||p.maps.length>32||p.maps.some(m=>typeof m.uid!=='string'||!m.uid.trim()||m.uid.length>120)
 ||(revision===1?c.previous_journal_id!==null||c.previous_request_id!==null:!c.previous_journal_id||!c.previous_request_id)
 ||!['planned','provisioning','reported_ready','uncertain','closed'].includes(c.report_state))throw Error('room_delivery_invalid_context');
 return {confirm:true,requestId:id(c),previousRequestId:c.previous_request_id,expectedRevision:revision-1,planId:c.plan_id,scopeToken:c.plan_sha256,state:c.report_state,provider:'nadeo-club',clubId:p.clubId,roomName:p.roomName,mapUids:p.maps.map(m=>m.uid),reason:'PG room execution journal',activityId:c.provider_api_room_id,internalRoomId:c.provider_internal_room_id,serverLogin:null,attestReadback:c.report_state==='reported_ready',...(c.report_state==='closed'?{attestProviderClosed:true as const}:{})};
}

// Reporting only; no provider write or join delivery. The application schedules
// this service only through the explicit disabled-by-default deployment option.
export class RoomAssignmentSync {
 private running=false;
 private readonly base:URL;
 constructor(private readonly pool:DatabasePool,private readonly options:{apiBaseUrl:string;token:string;leagueId:string}){
  this.base=new URL(options.apiBaseUrl);
  if(this.base.protocol!=='https:'||this.base.username||this.base.password||options.token.length<32||!key(options.leagueId))throw Error('Invalid room coordinator configuration');
 }
 async sweep():Promise<{queued:number;acknowledged:number;deferred:number;invalid:number}>{
  const counts={queued:0,acknowledged:0,deferred:0,invalid:0};if(this.running)return counts;this.running=true;
  try{
   // Only queue a successor after its predecessor has a durable acknowledgment.
   // Parallel workers materialize the same deterministic request, not new intent.
   const candidates=await this.pool.query<Candidate>(`SELECT c.*,prior.request_id AS previous_request_id
    FROM scrim_room_assignment_delivery_candidates c
    LEFT JOIN room_assignment_delivery prior ON prior.journal_id=c.previous_journal_id AND prior.acknowledged_at IS NOT NULL
    LEFT JOIN room_assignment_delivery existing ON existing.journal_id=c.journal_id
    WHERE c.league_id=$1 AND existing.journal_id IS NULL AND (c.previous_journal_id IS NULL OR prior.journal_id IS NOT NULL)
    ORDER BY c.journal_id LIMIT 20`,[this.options.leagueId]);
   for(const c of candidates.rows){
    let report:Report;try{report=makeReport(c);}catch{counts.invalid++;continue;}
    const result=await this.pool.query(`INSERT INTO room_assignment_delivery(journal_id,league_id,session_id,season_id,request_id,report_revision,request_json)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(journal_id) DO NOTHING`,
      [c.journal_id,c.league_id,c.aggregate_id,c.season_id,report.requestId,Number(c.report_revision),JSON.stringify(report)]);
    counts.queued+=result.rowCount??0;
   }
   const due=await this.pool.query<Delivery>(`SELECT * FROM room_assignment_delivery WHERE league_id=$1 AND acknowledged_at IS NULL AND next_attempt_at<=now() ORDER BY next_attempt_at,journal_id LIMIT 20`,[this.options.leagueId]);
   for(const d of due.rows){
    try{
     await this.send(d);
     const ack=await this.pool.query("UPDATE room_assignment_delivery SET acknowledged_at=now(),last_error=NULL WHERE journal_id=$1 AND request_id=$2 AND acknowledged_at IS NULL",[d.journal_id,d.request_id]);
     counts.acknowledged+=ack.rowCount??0;
    }catch{
     const delay=Math.min(3600,30*2**Math.min(d.attempts,7));
     await this.pool.query("UPDATE room_assignment_delivery SET attempts=attempts+1,next_attempt_at=now()+($2*interval '1 second'),last_error='delivery_deferred' WHERE journal_id=$1 AND acknowledged_at IS NULL",[d.journal_id,delay]);
     counts.deferred++;
    }
   }
   return counts;
  }finally{this.running=false;}
 }
 private async send(d:Delivery){
  const p=d.request_json;
  if(!key(d.session_id)||d.league_id!==this.options.leagueId||p.requestId!==d.request_id||p.expectedRevision+1!==d.report_revision)throw Error('room_delivery_invalid_context');
  const response=await fetch(new URL('/v1/internal/scrim-intake/'+encodeURIComponent(d.session_id)+'/room-sync',this.base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+this.options.token,'Content-Type':'application/json',accept:'application/json'},body:JSON.stringify(p)});
  if(!response.ok)throw Error('room_delivery_failed');
  const a=await response.json() as Record<string,unknown>;
  if(a.leagueId!==d.league_id||a.sessionId!==d.session_id||a.seasonId!==d.season_id||a.revision!==d.report_revision||a.requestId!==p.requestId||a.planId!==p.planId||a.scopeToken!==p.scopeToken||a.state!==p.state||a.provider!==p.provider||a.clubId!==p.clubId||a.roomName!==p.roomName||!same(a.mapUids,p.mapUids)||a.activityId!==p.activityId||a.internalRoomId!==p.internalRoomId||a.serverLogin!==null||a.reason!==p.reason||a.source!=='coordinator_reported'||a.actorTmidNumber!==null||a.authority!=='reported_only'||a.joinAuthorized!==false)throw Error('room_delivery_ack_invalid');
 }
}
