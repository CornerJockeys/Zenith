const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=()=>{throw Error("scrim_live_status_unavailable");};
async function boundedJson(response){
 const reader=response.body?.getReader();if(!reader)fail();let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768)fail();chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
export async function readLiveScrimStatus(env,a){
 if(a.environment!=="production"||!key(a.leagueId)||!pos(a.tmidNumber)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!/^([a-f0-9]{64})$/.test(env.SCRIM_STATUS_BRIDGE_TOKEN??""))fail();
 const origin=new URL(env.SCRIM_STATUS_BRIDGE_ORIGIN??"");if(origin.protocol!=="https:"||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)fail();
 const requestId=crypto.randomUUID();
 const response=await fetch(new URL("/internal/v1/player-status",origin),{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),headers:{Authorization:"Bearer "+env.SCRIM_STATUS_BRIDGE_TOKEN,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({leagueId:a.leagueId,playerId:"TM"+a.tmidNumber,discordUserId:a.discordUserId,requestId})});
 if(!response.ok)fail();
 const v=await boundedJson(response),now=Math.floor(Date.now()/1000);
 if(v?.schema!=="zenith.coordinator-player-status.v1"||v.requestId!==requestId||!pos(v.asOf)||v.asOf>now+5||now-v.asOf>30||typeof v.queuesEnabled!=="boolean"||typeof v.truncated!=="boolean"||!Array.isArray(v.queues)||v.queues.length>10||!Array.isArray(v.sessions)||v.sessions.length>10||v.queues.some(q=>!key(q?.queueKey)||!pos(q.joinedAt)||q.joinedAt>v.asOf+5)||v.sessions.some(s=>!key(s?.id)||!key(s.queueKey)||!["forming","checkin","active","submitted"].includes(s.status)||typeof s.checkedIn!=="boolean"||!pos(s.participantCount)||!Number.isSafeInteger(s.readyCount)||s.readyCount<0||s.readyCount>s.participantCount)||new Set(v.sessions.map(s=>s.id)).size!==v.sessions.length)fail();
 return {schema:"zenith.activity-live-scrim-status.v1",asOf:v.asOf,queuesEnabled:v.queuesEnabled,truncated:v.truncated,queues:v.queues.map(q=>({queueKey:q.queueKey,joinedAt:q.joinedAt})),sessions:v.sessions.map(s=>({id:s.id,queueKey:s.queueKey,status:s.status,checkedIn:s.checkedIn,readyCount:s.readyCount,participantCount:s.participantCount})),joinAuthorized:false,competitiveCreditConfirmed:false};
}
