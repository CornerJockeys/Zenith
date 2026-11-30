import type { ScrimAdmissionCheck } from '../core/queue-service.js';

export class ScrimCoordinatorClient {
  private readonly base: URL;
  constructor(baseUrl:string,private readonly token?:string) {
    this.base=new URL(baseUrl);
    if(this.base.protocol!=='https:'||this.base.username||this.base.password)throw new Error('Invalid scrim coordinator URL');
  }
  async request(path:string,body:object):Promise<Response>{
    if(!/^(identity\/resolve|admission\/check|[A-Za-z0-9._:-]{1,120}\/(register|cancel|participant-context))$/.test(path))throw new Error('Invalid scrim coordinator path');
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
    if(v.sessionType!=='scrims'||v.sessionId!==scrimId||!['collecting','closed','cancelled'].includes(v.status)||!['plan_unconfirmed','activation_unconfirmed','activation_conflict','activation_confirmed'].includes(v.activationState)||!['manual_room_unreported','reported_room_stale','reported_room_only'].includes(v.roomContextState)||!(v.side===null||v.side==='A'||v.side==='B')||!Array.isArray(v.maps)||v.maps.length>32||v.maps.some((m,i)=>m.order!==i+1||typeof m.key!=='string'||typeof m.uid!=='string')||v.joinAuthorized!==false||v.automaticBindingAllowed!==false||v.competitiveCreditConfirmed!==false)throw Error('Scrim context could not be confirmed.');
    return v;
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
  activationState:string;side:'A'|'B'|null;maps:{order:number;key:string;uid:string}[];
  roomContextState:string;expectedRoom:{roomName?:string;status?:string;stale?:boolean}|null;
  joinAuthorized:false;automaticBindingAllowed:false;competitiveCreditConfirmed:false;
}
