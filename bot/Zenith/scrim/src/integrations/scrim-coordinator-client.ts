import type { ScrimAdmissionCheck } from '../core/queue-service.js';

export class ScrimCoordinatorClient {
  private readonly base: URL;
  constructor(baseUrl:string,private readonly token?:string) {
    this.base=new URL(baseUrl);
    if(this.base.protocol!=='https:'||this.base.username||this.base.password)throw new Error('Invalid scrim coordinator URL');
  }
  async request(path:'identity/resolve'|'admission/check',body:object):Promise<Response>{
    if(!this.token||this.token.length<32)throw new Error('Scrim admission service is not configured.');
    try{
      return await fetch(new URL('/v1/internal/scrim-intake/'+path,this.base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json',accept:'application/json'},body:JSON.stringify(body)});
    }catch{throw new Error('Scrim admission service is temporarily unavailable. Please retry.');}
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
