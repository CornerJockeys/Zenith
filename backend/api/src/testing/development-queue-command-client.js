import {fetchWithoutRedirect} from "./no-redirect-fetch.js";
// Source-only HTTP adapter for the single canonical Discord Worker.
// Signed Test Team panel dispatches here; transport commissioning remains gated. Never access a raw local/private URL from the Worker.
const fail=()=>{throw Error('development_queue_bridge_unavailable');};
const snowflake=x=>typeof x==='string'&&/^\d{17,20}$/.test(x);
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x)&&x!=='.'&&x!=='..';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
async function boundedJson(response){
 const reader=response.body?.getReader();if(!reader)fail();
 const chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096)fail();chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});}
 const joined=new Uint8Array(size);let i=0;for(const chunk of chunks){joined.set(chunk,i);i+=chunk.byteLength;}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(joined));}catch{fail();}
}
export async function readDevelopmentQueueCommand(env,scope,fetcher=fetch){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=='production'||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||
  env.TEST_PANEL_ENABLED!=='true'||env.TEST_SCRIM_COMMAND_BRIDGE_ENABLED!=='true'||
  !/^[a-f0-9]{64}$/.test(env.TEST_SCRIM_COMMAND_BRIDGE_TOKEN??'')||
  !key(scope?.leagueId)||!snowflake(scope?.discordUserId)||!uuid(scope?.requestId)||scope.action!=='status')fail();
 const origin=new URL(env.TEST_SCRIM_COMMAND_BRIDGE_ORIGIN??'');
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.port||
    origin.pathname!=='/'||origin.search||origin.hash||origin.hostname==='localhost'||
    /^\d+\.\d+\.\d+\.\d+$/.test(origin.hostname)||!origin.hostname.includes('.'))fail();
 const body={schema:'zenith.development-queue-command.v1',leagueId:scope.leagueId,
  discordUserId:scope.discordUserId,requestId:scope.requestId,action:'status',queueKey:null};
 const response=await fetchWithoutRedirect(fetcher,new URL('/internal/v1/development-command',origin),{
  method:'POST',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+env.TEST_SCRIM_COMMAND_BRIDGE_TOKEN,'Content-Type':'application/json',Accept:'application/json'},
  body:JSON.stringify(body)
 });
 if(!response.ok)fail();
 const data=await boundedJson(response),now=Math.floor(Date.now()/1000);
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='action,asOf,queues,queuesEnabled,requestId,schema,sessions,truncated'||
   data.schema!=='zenith.development-command-result.v1'||data.requestId!==scope.requestId||data.action!=='status'||
   !Number.isSafeInteger(data.asOf)||data.asOf<now-30||data.asOf>now+5||
   typeof data.queuesEnabled!=='boolean'||typeof data.truncated!=='boolean'||
   !Array.isArray(data.queues)||data.queues.length>10||!Array.isArray(data.sessions)||data.sessions.length>10||
   data.queues.some(q=>!key(q?.queueKey)||!Number.isSafeInteger(q.joinedAt)||q.joinedAt<1||q.joinedAt>data.asOf+5)||
   data.sessions.some(s=>!key(s?.id)||!key(s.queueKey)||!['forming','checkin','active','submitted'].includes(s.status)||
    typeof s.checkedIn!=='boolean'||!Number.isSafeInteger(s.readyCount)||s.readyCount<0||
    !Number.isSafeInteger(s.participantCount)||s.participantCount<1||s.readyCount>s.participantCount))fail();
 return {schema:'zenith.development-queue-status.v1',asOf:data.asOf,queuesEnabled:data.queuesEnabled,
  truncated:data.truncated,queues:data.queues,sessions:data.sessions,competitiveCreditConfirmed:false};
}

 // Caller must authorize the signed Discord actor against the Test Team before
 // invoking this adapter. No automatic retries: a timeout may follow a write.
export async function executeDevelopmentQueueCommand(env,scope,fetcher=fetch){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=='production'||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||
  env.TEST_PANEL_ENABLED!=='true'||env.TEST_SCRIM_COMMAND_BRIDGE_ENABLED!=='true'||
  env.TEST_SCRIM_COMMAND_MUTATIONS_ENABLED!=='true'||
  !/^[a-f0-9]{64}$/.test(env.TEST_SCRIM_COMMAND_BRIDGE_TOKEN??'')||
  !key(env.TEST_SCRIM_COMMAND_QUEUE_KEY)||!key(scope?.leagueId)||!snowflake(scope?.discordUserId)||
  !uuid(scope?.requestId)||!['join','leave','retry','checkin'].includes(scope?.action))fail();
 const origin=new URL(env.TEST_SCRIM_COMMAND_BRIDGE_ORIGIN??'');
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.port||
    origin.pathname!=='/'||origin.search||origin.hash||origin.hostname==='localhost'||
    /^\d+\.\d+\.\d+\.\d+$/.test(origin.hostname)||!origin.hostname.includes('.'))fail();
 const action=scope.action;
 const body={schema:'zenith.development-queue-command.v1',leagueId:scope.leagueId,
  discordUserId:scope.discordUserId,requestId:scope.requestId,action,
  queueKey:action==='checkin'?null:env.TEST_SCRIM_COMMAND_QUEUE_KEY};
 const response=await fetchWithoutRedirect(fetcher,new URL('/internal/v1/development-command',origin),{
  method:'POST',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+env.TEST_SCRIM_COMMAND_BRIDGE_TOKEN,'Content-Type':'application/json',Accept:'application/json'},
  body:JSON.stringify(body)
 });
 if(!response.ok)fail();
 const data=await boundedJson(response);
 const fields={join:['formed','joined'],leave:['left'],retry:['formed'],checkin:['sessionStatus']}[action];
 const expected=['schema','requestId','action','competitiveCreditConfirmed',...fields].sort().join(',');
 // Worker-first rolling upgrade: accept old durable receipts as well as the
 // single new, tightly validated optional snapshot field on join responses.
 const progressPresent=action==='join'&&data!=null&&Object.hasOwn(data,'queueProgress');
 const progress=data?.queueProgress;
 const keys=progressPresent?['schema','requestId','action','competitiveCreditConfirmed',...fields,'queueProgress'].sort().join(','):expected;
 const validProgress=progress===null?data?.formed===false:
  progress!=null&&typeof progress==='object'&&!Array.isArray(progress)&&Object.keys(progress).sort().join(',')==='capacity,players'&&
  progress.capacity===4&&Number.isSafeInteger(progress.players)&&progress.players>=1&&progress.players<=progress.capacity&&
  (!data.formed||progress.players===progress.capacity);
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!==keys||
  data.schema!=='zenith.development-command-result.v1'||data.requestId!==scope.requestId||
  data.action!==action||data.competitiveCreditConfirmed!==false||
  (action==='join'&&(data.joined!==true||typeof data.formed!=='boolean'||(progressPresent&&!validProgress)))||
  (action==='leave'&&typeof data.left!=='boolean')||
  (action==='retry'&&typeof data.formed!=='boolean')||
  (action==='checkin'&&!['checkin','active','cancelled','submitted','completed'].includes(data.sessionStatus)))fail();
 return data;
}
