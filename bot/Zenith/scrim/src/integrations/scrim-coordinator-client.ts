import {parseDevelopmentQueueConfig} from '../config/development-queue.js';
import type {PlannedScrimMap} from '../core/match-plan.js';
import {createHash} from "node:crypto";
import {downloadScrimAttachment,type ScrimAttachment} from "../discord/scrim-attachment.js";
import type { ScrimAdmissionCheck } from '../core/queue-service.js';

export class ScrimCoordinatorClient {
  private readonly base: URL;
  constructor(baseUrl:string,private readonly token?:string) {
    this.base=new URL(baseUrl);
    if(this.base.protocol!=='https:'||this.base.username||this.base.password)throw new Error('Invalid scrim coordinator URL');
  }
  async request(path:string,body:object):Promise<Response>{
    if(path.split('/').some(part=>part==='.'||part==='..')||!/^(identity\/resolve|admission\/(check|operational-state|ffa-config)|[A-Za-z0-9._:-]{1,120}\/(register|cancel|participant-context|receipt-status|history|card|economy))$/.test(path))throw new Error('Invalid scrim coordinator path');
    if(!this.token||this.token.length<32)throw new Error('Scrim admission service is not configured.');
    try{
      return await fetch(new URL('/v1/internal/scrim-intake/'+path,this.base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json',accept:'application/json'},body:JSON.stringify(body)});
    }catch{throw new Error('Scrim admission service is temporarily unavailable. Please retry.');}
  }
  async participantContext(scrimId:string,playerId:string,discordUserId:string):Promise<ScrimParticipantContext>{
    if(!/^TM[1-9]\d*$/.test(playerId)||!Number.isSafeInteger(Number(playerId.slice(2))))throw Error('Scrim identity not confirmed.');
    const response=await this.request(scrimId+'/participant-context',{tmidNumber:Number(playerId.slice(2)),discordUserId});
    if(!response.ok)throw Error('Scrim context could not be confirmed.');
    const v=await response.json() as ScrimParticipantContext;
    if(v.sessionType!=='scrims'||v.sessionId!==scrimId||!['collecting','closed','cancelled'].includes(v.status)||!['plan_unconfirmed','activation_unconfirmed','activation_conflict','activation_confirmed'].includes(v.activationState)||!['manual_room_unreported','reported_room_stale','reported_room_only'].includes(v.roomContextState)||!(v.sidePolicyVersion==='ffa-slot-order-v1'?v.seasonId==='sandbox-weekend'&&['A','B','C','D'].includes(v.side??''):v.sidePolicyVersion===undefined&&(v.side===null||v.side==='A'||v.side==='B'))||!Array.isArray(v.maps)||v.maps.length>32||v.maps.some((m,i)=>m.order!==i+1||typeof m.key!=='string'||typeof m.uid!=='string')||v.joinAuthorized!==false||v.automaticBindingAllowed!==false||v.competitiveCreditConfirmed!==false)throw Error('Scrim context could not be confirmed.');
    if(v.participants!==undefined&&(!Array.isArray(v.participants)||v.participants.length>64||v.participants.some(p=>!Number.isSafeInteger(p.tmidNumber)||p.tmidNumber<1||typeof p.name!=='string'||p.name.length>120||!['A','B','C','D'].includes(p.side))))throw Error('Scrim roster could not be confirmed.');
    return v;
  }
  async submitRecording(scrimId:string,playerId:string,discordUserId:string,interactionId:string,attachment:ScrimAttachment):Promise<ScrimArchiveAck>{
    const tmidNumber=Number(playerId.slice(2));
    if(!/^TM[1-9]\d*$/.test(playerId)||!Number.isSafeInteger(tmidNumber)||!/^[A-Za-z0-9._:-]{1,120}$/.test(scrimId)||scrimId==='.'||scrimId==='..'||!/^\d{5,32}$/.test(interactionId)||!this.token||this.token.length<32)throw Error('Invalid scrim submission.');
    const context=await this.participantContext(scrimId,playerId,discordUserId);
    if(context.status==='cancelled')throw Error('Scrim cancelled.');
    const bytes=await downloadScrimAttachment(attachment);
    const hex=createHash('sha256').update('zenith-discord-scrim:'+interactionId).digest('hex').slice(0,32);
    const uploadUuid=hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
    const response=await fetch(new URL('/v1/internal/scrim-intake/'+scrimId+'/manual-recording',this.base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json','X-Scrim-Tmid':String(tmidNumber),'X-Scrim-Discord-Actor':discordUserId,'X-Recording-Id':uploadUuid},body:bytes});
    if(!response.ok)throw Error('Scrim archive not confirmed.');
    const v=await response.json() as ScrimArchiveAck;
    if(v.status!=='archived'||v.archived!==true||v.source!=='manual'||v.sessionId!==scrimId||!/^[a-f0-9]{64}$/.test(v.receiptId)||v.byteLength!==bytes.byteLength||v.sha256!==createHash('sha256').update(new Uint8Array(bytes)).digest('hex')||v.processing!=='queued')throw Error('Scrim archive acknowledgment not confirmed.');
    return v;
  }
  async playerEconomy(seasonId:string,division:string|null,playerId:string,discordUserId:string):Promise<PlayerEconomySummary>{
    const tmidNumber=Number(playerId.slice(2)),key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(v);
    if(!/^TM[1-9]\d*$/.test(playerId)||!Number.isSafeInteger(tmidNumber)||!key(seasonId)||division!==null&&!key(division))throw Error('Eligibility scope unavailable.');
    const response=await this.request('participant/economy',{seasonId,division,tmidNumber,discordUserId});
    if(!response.ok)throw Error('Eligibility unavailable.');
    const v=await response.json() as PlayerEconomySummary;
    const nullableCount=(n:unknown)=>n===null||Number.isSafeInteger(n)&&Number(n)>=0;
    const nullableDate=(d:unknown)=>d===null||typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d);
    const nullableFlag=(x:unknown)=>x===null||typeof x==='boolean';
    if(v.schema!=='zenith.player-economy-summary.v1'||v.seasonId!==seasonId||v.division!==division||v.tmidNumber!==tmidNumber||!Number.isSafeInteger(v.asOf)||v.asOf<1||!Array.isArray(v.divisions)||v.divisions.length>32||v.divisions.some(x=>!key(x))||!['select_division','unconfigured','roster_unconfirmed','no_visible_roster','ambiguous_roster','ready'].includes(v.status)||v.automaticDecisionAllowed!==false||v.scrimSourceCommissioned!==false||v.eloVisibility!=='private'||v.liveRatingApplicationAvailable!==false||!(v.salary===null||typeof v.salary==='number'&&Number.isSafeInteger(v.salary*2)&&v.salary>=0))throw Error('Eligibility unavailable.');
    if(v.official!==null&&(!nullableFlag(v.official.eligible)||!nullableFlag(v.official.competitiveClearance)||!nullableDate(v.official.eligibleThrough)||!nullableCount(v.official.daysRemaining)||typeof v.official.warning!=='boolean'))throw Error('Eligibility unavailable.');
    if(v.candidate!==null){const c=v.candidate;if(!['unknown','meets_threshold','below_threshold'].includes(c.status)||![c.activePoints,c.requiredPoints,c.pointsNeeded,c.qualifyingScrims,c.pendingScrims,c.daysRemaining].every(nullableCount)||!nullableDate(c.eligibleThrough)||typeof c.warning!=='boolean'||(c.nextExpiration!==null&&(!nullableDate(c.nextExpiration.expiresDate)||!nullableCount(c.nextExpiration.points))))throw Error('Eligibility unavailable.');}
    if(v.status!=='ready'&&(v.official!==null||v.candidate!==null))throw Error('Eligibility unavailable.');
    return v;
  }
  async playerCard(scrimId:string,playerId:string,discordUserId:string):Promise<ScrimPerformanceCard>{
    const tmidNumber=Number(playerId.slice(2));
    if(!/^TM[1-9]\d*$/.test(playerId)||!Number.isSafeInteger(tmidNumber)||!/^[A-Za-z0-9._:-]{1,120}$/.test(scrimId)||scrimId==='.'||scrimId==='..')throw Error('Invalid card request.');
    const response=await this.request(scrimId+'/card',{tmidNumber,discordUserId});
    if(!response.ok)throw Error('Card unavailable.');
    const v=await response.json() as ScrimPerformanceCard;
    const nonnegative=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>=0;
    if(v.schema!=='zenith.scrim-performance-card.v1'||v.sessionId!==scrimId||v.scoringVerified!==false||v.competitiveCreditConfirmed!==false||!nonnegative(v.evidenceRevision)||!(v.reviewRevision===null||nonnegative(v.reviewRevision))||!['reviewed_candidate','development_observations','development_review_required','not_reviewed','under_review','stale_evidence','unsupported_review','unconfirmed_result'].includes(v.state))throw Error('Card unavailable.');
    if(v.state==='reviewed_candidate'||v.state==='development_observations'){
      const p=v.performance;
      const validPlayer=(r:ScrimCardPlayer)=>r&&nonnegative(r.tmidNumber)&&r.tmidNumber>0&&['A','B'].includes(r.side)&&nonnegative(r.points)&&nonnegative(r.finishes)&&nonnegative(r.dnfs);
      const validScore=(r:{A:number;B:number})=>r&&nonnegative(r.A)&&nonnegative(r.B);
      if(!p||!validScore(p.sidePoints)||!(v.state==='development_observations'?p.outcome===undefined:(typeof p.outcome==='string'&&['A','B','draw'].includes(p.outcome)))||!Array.isArray(p.players)||p.players.length<2||p.players.length>64||p.players.some(r=>!validPlayer(r)||typeof r.displayName!=='string'||!r.displayName||r.displayName.length>160)||new Set(p.players.map(r=>r.tmidNumber)).size!==p.players.length||!p.players.some(r=>r.tmidNumber===tmidNumber)||!Array.isArray(p.maps)||!p.maps.length||p.maps.length>32||p.maps.some((m,i)=>m.mapIndex!==i||typeof m.uid!=='string'||typeof m.mapLabel!=='string'||!m.mapLabel||m.mapLabel.length>160||!validScore(m.sidePoints)||!nonnegative(m.roundCount)||m.roundCount<1||m.roundCount>512||!Array.isArray(m.players)||m.players.length!==p.players.length||new Set(m.players.map(r=>r.tmidNumber)).size!==p.players.length||m.players.some(r=>!validPlayer(r)||!p.players.some(q=>q.tmidNumber===r.tmidNumber&&q.side===r.side)||!nonnegative(r.timingSamples)||r.timingSamples>r.finishes||!(r.bestTimeMs===null?r.timingSamples===0:Number.isSafeInteger(r.bestTimeMs)&&r.bestTimeMs>0&&r.timingSamples>0))))throw Error('Card unavailable.');
    }else if(v.performance!==null)throw Error('Card unavailable.');
    if(v.state==='development_observations'&&(v.recorderProgress?.state!=='observational_agreement'||v.recorderProgress.competitiveCreditConfirmed!==false))throw Error('Card unavailable.');
    if(v.state==='development_review_required'&&(typeof v.recorderProgress?.state!=='string'||v.recorderProgress.competitiveCreditConfirmed!==false))throw Error('Card unavailable.');
    return v;
  }
  async playerHistory(playerId:string,discordUserId:string,cursor:string|null):Promise<ScrimHistoryPage>{
    const tmidNumber=Number(playerId.slice(2));
    if(!/^TM[1-9]\d*$/.test(playerId)||!Number.isSafeInteger(tmidNumber)||cursor!==null&&(!/^[A-Za-z0-9_-]{1,512}$/.test(cursor)))throw Error('Invalid history request.');
    const response=await this.request('participant/history',{tmidNumber,discordUserId,cursor});
    if(!response.ok)throw Error('History unavailable.');
    const v=await response.json() as ScrimHistoryPage;
    if(v.schema!=='zenith.scrim-history.v1'||!Array.isArray(v.sessions)||v.sessions.length>3||typeof v.hasMore!=='boolean'||(v.hasMore?typeof v.nextCursor!=='string'||!/^[A-Za-z0-9_-]{1,512}$/.test(v.nextCursor):v.nextCursor!==null)||v.sessions.some(r=>!/^[A-Za-z0-9._:-]{1,120}$/.test(r.sessionId)||!/^[A-Za-z0-9._:-]{1,120}$/.test(r.queueKey)||!Number.isSafeInteger(r.createdAt)||r.createdAt<1||!['collecting','closed','cancelled'].includes(r.status)||!['competitive','casual','development'].includes(r.policy)||!['none','awaiting_archive','archived','parsed','review_required'].includes(r.evidenceState)||!['under_review','not_reviewed','stale_evidence','review_recorded'].includes(r.reviewState)||r.competitiveCreditConfirmed!==false))throw Error('History unavailable.');
    return v;
  }
  async ownedReceipt(receiptId:string,playerId:string,discordUserId:string):Promise<ScrimOwnedReceipt>{
    const tmidNumber=Number(playerId.slice(2));
    if(!/^TM[1-9]\d*$/.test(playerId)||!Number.isSafeInteger(tmidNumber)||!/^[a-f0-9]{64}$/.test(receiptId))throw Error('Invalid receipt.');
    const response=await this.request(receiptId+'/receipt-status',{tmidNumber,discordUserId});
    if(!response.ok)throw Error('Receipt unavailable.');
    const v=await response.json() as ScrimOwnedReceipt;
    if(v.schema!=='zenith.owned-receipt-status.v1'||v.sessionType!=='scrims'||v.receipt?.receiptId!==receiptId||v.progress?.competitiveCreditConfirmed!==false||!['recorder','manual','unknown'].includes(v.receipt.source)||!['archive_recorded','archive_unconfirmed','awaiting_archive'].includes(v.receipt.archiveState)||!['pending','parsed','review'].includes(v.receipt.processingState)||!['collecting','closed','cancelled'].includes(v.sessionStatus)||!['under_review','not_reviewed','stale_evidence','review_recorded'].includes(v.progress.reviewState)||!/^[A-Za-z0-9._:-]{1,120}$/.test(v.sessionId))throw Error('Receipt unavailable.');
    return v;
  }
  async ffaConfig(leagueId:string):Promise<{revision:number;maps:PlannedScrimMap[]}>{
    const response=await this.request('admission/ffa-config',{});
    if(!response.ok)throw Error('FFA configuration unavailable. Contact league staff.');
    const v=await response.json();
    if(v?.schema!=='zenith.scrim-ffa-runtime.v1'||v.environment!=='testing'||v.leagueId!==leagueId||v.seasonId!=='sandbox-weekend'||v.queueKey!=='development'||!Number.isSafeInteger(v.revision)||v.revision<1)throw Error('FFA configuration unavailable.');
    const cfg=parseDevelopmentQueueConfig(v.maps);
    return {revision:v.revision,maps:cfg.maps.map(m=>({...m}))};
  }
  async registerPlan(scrimId:string,body:object):Promise<string>{
    const response=await this.request(scrimId+'/register',body);
    if(!response.ok)throw Error('Scrim plan registration could not be confirmed. Please retry.');
    const result=await response.json() as {scrimId?:string;status?:string;planSha256?:string};
    if(result.scrimId!==scrimId||result.status!=='collecting'||typeof result.planSha256!=='string'||!(/^[a-f0-9]{64}$/).test(result.planSha256))throw Error('Scrim plan acknowledgment could not be confirmed.');
    return result.planSha256;
  }
  async cancelPlan(scrimId:string,body:object):Promise<void>{
    const response=await this.request(scrimId+'/cancel',body);
    if(!response.ok)throw Error('Scrim cancellation could not be confirmed.');
    const result=await response.json() as {scrimId?:string;status?:string};
    if(result.scrimId!==scrimId||result.status!=='cancelled')throw Error('Scrim cancellation acknowledgment could not be confirmed.');
  }
  async operationalState(leagueId:string):Promise<'enabled'|'paused'|'disabled'>{
    const response=await this.request('admission/operational-state',{});
    if(!response.ok)throw Error('Scrim operational state unavailable.');
    const data=await response.json();
    if(data.schema!=='zenith.scrim-operational-state.v1'||data.leagueId!==leagueId||!['enabled','paused','disabled'].includes(data.state)||!Number.isSafeInteger(data.asOf)||Math.abs(Date.now()/1000-data.asOf)>30)throw Error('Scrim operational state unavailable.');
    return data.state;
  }
  admissionCheck(leagueId:string,seasonId:string):ScrimAdmissionCheck {
    return async (requestedLeague,queueKey,participants)=>{
      if(requestedLeague!==leagueId||!seasonId)throw new Error('Scrim admission service is not configured.');
      const ids=participants.map(p=>{
        if(!/^TM[1-9]\d*$/.test(p.playerId))throw new Error('Scrim player identity is not confirmed.');
        const tmidNumber=Number(p.playerId.slice(2));
        if(!Number.isSafeInteger(tmidNumber))throw new Error('Scrim player identity is not confirmed.');
        return {tmidNumber,discordUserId:p.discordUserId};
      });
      const response=await this.request('admission/check',{seasonId,queueKey,participants:ids});
      if(!response.ok)throw new Error('Scrim admission could not be confirmed. Please retry.');
      const data=await response.json() as {seasonId?:unknown;queueKey?:unknown;checkedAt?:unknown;allowed?:unknown;participants?:{tmidNumber:unknown;allowed:unknown;code:unknown}[]};
      if(data.seasonId!==seasonId||data.queueKey!==queueKey||!Number.isSafeInteger(data.checkedAt)||Math.abs(Date.now()/1000-Number(data.checkedAt))>30||!Array.isArray(data.participants)||data.participants.length!==ids.length||ids.some(p=>data.participants?.filter(x=>x.tmidNumber===p.tmidNumber).length!==1)||data.participants.some(x=>typeof x.allowed!=='boolean')||data.allowed!==data.participants.every(x=>x.allowed))throw new Error('Scrim admission response could not be confirmed.');
      if(data.allowed!==true)throw new Error(ids.length===1?'You are not currently cleared for scrims. Contact league staff if you believe this is incorrect.':'Scrim participants could not all be cleared. Contact league staff or retry after restrictions are resolved.');
    };
  }
}

export interface ScrimParticipantContext {
  sessionType:'scrims';sessionId:string;seasonId:string;status:string;scopeToken:string|null;
  activationState:string;side:'A'|'B'|'C'|'D'|null;sidePolicyVersion?:'ffa-slot-order-v1';maps:{order:number;key:string;uid:string}[];
  roomContextState:string;participants?:{tmidNumber:number;name:string;side:string}[];expectedRoom:{roomName?:string;serverLogin?:string;status?:string;stale?:boolean}|null;
  joinAuthorized:false;automaticBindingAllowed:false;competitiveCreditConfirmed:false;
}

export interface ScrimArchiveAck {status:'archived';archived:true;source:'manual';sessionId:string;receiptId:string;sha256:string;byteLength:number;processing:'queued'}
export interface ScrimOwnedReceipt {schema:string;sessionType:string;sessionId:string;sessionStatus:string;receipt:{receiptId:string;source:string;archiveState:string;processingState:string};progress:{competitiveCreditConfirmed:false;reviewState:string}}

export interface ScrimHistoryPage {schema:string;hasMore:boolean;nextCursor:string|null;sessions:{sessionId:string;queueKey:string;policy:string;createdAt:number;status:string;evidenceState:string;reviewState:string;competitiveCreditConfirmed:false}[]}

export interface ScrimCardPlayer {tmidNumber:number;side:string;points:number;finishes:number;dnfs:number}
export interface ScrimCardMapPlayer extends ScrimCardPlayer {bestTimeMs:number|null;timingSamples:number}
export interface ScrimPerformanceCard {schema:string;sessionId:string;state:string;recorderProgress?:{state:string;competitiveCreditConfirmed:false};evidenceRevision:number;reviewRevision:number|null;scoringVerified:false;competitiveCreditConfirmed:false;performance:null|{sidePoints:{A:number;B:number};outcome?:string;players:(ScrimCardPlayer&{displayName:string})[];maps:{mapIndex:number;uid:string;mapLabel:string;sidePoints:{A:number;B:number};roundCount:number;players:ScrimCardMapPlayer[]}[]}}

export interface PlayerEconomySummary {schema:string;seasonId:string;division:string|null;tmidNumber:number;asOf:number;divisions:string[];status:string;official:null|{eligible:boolean|null;competitiveClearance:boolean|null;eligibleThrough:string|null;daysRemaining:number|null;warning:boolean};candidate:null|{status:string;activePoints:number|null;requiredPoints:number|null;pointsNeeded:number|null;qualifyingScrims:number|null;pendingScrims:number|null;eligibleThrough:string|null;daysRemaining:number|null;warning:boolean;nextExpiration:null|{expiresDate:string;points:number}};salary:number|null;automaticDecisionAllowed:false;scrimSourceCommissioned:false;eloVisibility:'private';liveRatingApplicationAvailable:false}

