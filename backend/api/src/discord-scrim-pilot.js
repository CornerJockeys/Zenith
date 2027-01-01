import {LEAGUE_GUILD_ID,DISCORD_APPLICATION_ID} from './discord-platform.js';
import {getPlayerIdentityByDiscord} from './player-identity.js';
import {readDevelopmentQueueCommand,executeDevelopmentQueueCommand} from './scrim-pilot-command-client.js';
import {readScrimParticipantContext} from './scrim-participant-context.js';
import {readFrozenScrimPlan} from './scrim-frozen-plan.js';
import {archiveScrimRecording} from './scrim-recording-intake.js';
import {fetchWithoutRedirect} from './testing/no-redirect-fetch.js';

const reply=content=>Response.json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
export async function handleDiscordScrimPilot(i,env,leagueId,fetcher=fetch,ctx){
 const actor=i?.member?.user?.id;
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=='production'||env.SCRIM_PRODUCTION_PILOT_ENABLED!=='true'||
    env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||!env.OPS_CONTROL_DB||
    !LEAGUE_GUILD_ID||i?.guild_id!==LEAGUE_GUILD_ID||i?.application_id!==DISCORD_APPLICATION_ID||
    i?.type!==2||i?.data?.name!=='scrim'||i?.member?.user?.bot===true||!/^\d{17,20}$/.test(actor??''))
   return reply('Scrim pilot unavailable.');
 const opts=i.data.options??[], action=opts[0]?.name;
 if(action==='submit')return submitPilotRecording(i,env,leagueId,fetcher,ctx);
 if(action==='info'){
  const args=opts[0]?.options??[],session=args.find(x=>x.name==='session'&&x.type===3)?.value;
  if(opts.length!==1||opts[0]?.type!==1||args.length!==1||typeof session!=='string'||!/^[A-Za-z0-9._:-]{1,120}$/.test(session)||session==='.'||session==='..')return reply('Provide a scrim ID.');
  try{
   const p=await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,actor);
   if(!p||p.discordUserId!==actor||p.membershipStatus!=='active')throw Error();
   const c=await readScrimParticipantContext(env.OPS_CONTROL_DB,{leagueId,scrimId:session,tmidNumber:p.tmidNumber,discordUserId:actor,environment:'production'});
   if(c.queueKey!=='pilot'||c.policy!=='development')throw Error();
   const room=c.expectedRoom;
   return reply(room&&!room.stale&&c.status==='collecting'?'Scrim `'+session+'` — room **'+room.roomName+'** (server login `'+room.serverLogin+'`). Play 3 maps.':'Scrim `'+session+'` — '+c.status+'. Room '+(room?'unavailable for play.':'assignment pending.'));
  }catch{return reply('Scrim information is unavailable for this account.');}
 }
 if(action==='info'){
  const args=opts[0]?.options??[],session=args[0]?.value;
  if(opts.length!==1||opts[0]?.type!==1||!Array.isArray(args)||args.length!==1||args[0]?.name!=='session'||
     args[0]?.type!==3||typeof session!=='string'||!/^[A-Za-z0-9._:-]{1,120}$/.test(session))return reply('Provide a valid scrim ID.');
  try{
   const p=await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,actor);
   if(!p||p.discordUserId!==actor||p.membershipStatus!=='active')throw Error();
   const c=await readScrimParticipantContext(env.OPS_CONTROL_DB,{leagueId,scrimId:session,tmidNumber:p.tmidNumber,discordUserId:actor,environment:'production'});
   if(c.queueKey!=='pilot'||c.policy!=='development')throw Error();
   const frozen=await readFrozenScrimPlan(env.OPS_CONTROL_DB,{leagueId,scrimId:session});
   if(!frozen||frozen.sha256!==c.scopeToken)throw Error();
   const side=s=>frozen.plan.participants.filter(x=>x.side===s).map(x=>'TM'+x.tmidNumber).join(', ');
   return reply(('**Zenith scrim pilot**\n'+session+' · '+c.status+'\nSide A: '+side('A')+'\nSide B: '+side('B')+
    '\nMaps: '+c.maps.map(m=>m.key).join(', ')+'\nArrange a manual room with staff. No competitive credit.').slice(0,1900));
  }catch{return reply('Scrim information is unavailable for this account.');}
 }
 if(!Array.isArray(opts)||opts.length!==1||opts[0]?.type!==1||
    !['join','leave','status','checkin','retry'].includes(action)||
    !(opts[0].options===undefined||Array.isArray(opts[0].options)&&opts[0].options.length===0))
   return reply('Unsupported scrim action.');
 const authorized=async()=>{
  const p=await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,actor);
  return p?.discordUserId===actor&&p.membershipStatus==='active';
 };
 try{
  if(!await authorized())return reply('An active Zenith registration is required.');
  if(!ctx?.waitUntil||typeof i.token!=='string'||!/^[A-Za-z0-9._-]{1,512}$/.test(i.token)||!/^\d{17,20}$/.test(i.id??''))return reply('Scrim pilot unavailable.');
  const hex=BigInt(i.id).toString(16).padStart(16,'0');
  if(hex.length!==16)return reply('Scrim pilot unavailable.');
  const requestId='00000000-'+hex.slice(0,4)+'-4000-8000-'+hex.slice(4);
  ctx.waitUntil((async()=>{
   let content='Action could not be confirmed. Check /scrim status before retrying.';
   try{
    if(await authorized()){
     const result=await (action==='status'?readDevelopmentQueueCommand:executeDevelopmentQueueCommand)(env,{leagueId,discordUserId:actor,requestId,action},fetcher);
     if(await authorized()){
      if(action==='status')content='Queue '+(result.queuesEnabled?'enabled':'unavailable')+'. Your queued entries: '+result.queues.length+'. Current sessions: '+result.sessions.map(s=>s.id+' ('+s.status+', '+s.readyCount+'/'+s.participantCount+' ready)').join(', ')+'.';
      if(action==='join')content=result.formed?'Scrim formed. Use /scrim checkin.':'Joined queue'+(result.queueProgress?' — '+result.queueProgress.players+'/'+result.queueProgress.capacity:'')+'.';
      if(action==='leave')content=result.left?'Left queue.':'No queue entry removed.';
      if(action==='retry')content=result.formed?'Scrim formed.':'No scrim formed.';
      if(action==='checkin')content='Check-in status: '+result.sessionStatus+'.';
     }
    }
   }catch{}
   try{await fetchWithoutRedirect(fetcher,'https://discord.com/api/v10/webhooks/'+DISCORD_APPLICATION_ID+'/'+i.token+'/messages/@original',{
    method:'PATCH',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},
    body:JSON.stringify({content:'**Zenith scrim pilot**\n'+content+'\nNo competitive credit.',allowed_mentions:{parse:[]}})
   });}catch{}
  })());
  return Response.json({type:5,data:{flags:64}});
 }catch{return reply('Scrim pilot unavailable.');}
}

// The Discord signature and league guild have already been checked by the caller.
// Each interaction creates its own receipt; retries of that interaction are idempotent.
async function submitPilotRecording(i,env,leagueId,fetcher,ctx){
 const deny=()=>reply('Provide your scrim ID and an original JSON file (maximum 5 MiB).');
 const args=i.data.options[0]?.options??[];
 if(i.data.options.length!==1||i.data.options[0]?.type!==1||!Array.isArray(args)||args.length!==2||
    !ctx?.waitUntil||!env.RECORDINGS_BUCKET||typeof i.token!=='string'||!/^[A-Za-z0-9._-]{1,512}$/.test(i.token)||!/^\d{17,20}$/.test(i.id??''))return deny();
 const session=args.find(x=>x.name==='session'&&x.type===3)?.value;
 const fileId=args.find(x=>x.name==='file'&&x.type===11)?.value;
 const file=i.data.resolved?.attachments?.[fileId];
 if(typeof session!=='string'||!/^[A-Za-z0-9._:-]{1,120}$/.test(session)||session==='.'||session==='..'||
    typeof fileId!=='string'||!/^\d{17,20}$/.test(fileId)||String(file?.id)!==fileId||
    typeof file?.filename!=='string'||!file.filename.toLowerCase().endsWith('.json')||file.filename.length>255||
    !Number.isSafeInteger(file.size)||file.size<1||file.size>5*1024*1024)return deny();
 let url;try{url=new URL(file.url);}catch{return deny();}
 if(url.protocol!=='https:'||url.username||url.password||url.port||
    !['cdn.discordapp.com','media.discordapp.net'].includes(url.hostname)||
    url.pathname.split('/')[1]!=='attachments'||url.pathname.split('/')[3]!==fileId)return deny();
 const actor=i.member.user.id;
 const context=async()=>{
  const p=await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,actor);
  if(!p||p.discordUserId!==actor||p.membershipStatus!=='active')throw Error();
  const c=await readScrimParticipantContext(env.OPS_CONTROL_DB,{leagueId,scrimId:session,tmidNumber:p.tmidNumber,discordUserId:actor,environment:'production'});
  if(c.queueKey!=='pilot'||c.policy!=='development'||c.status==='cancelled')throw Error();
  return {tmidNumber:p.tmidNumber,scopeToken:c.scopeToken};
 };
 try{await context();}catch{return reply('Scrim submission is unavailable for this account.');}
 ctx.waitUntil((async()=>{
  let content='Submission could not be confirmed. Keep your original file and contact staff.';
  try{
   const before=await context();
   const response=await fetchWithoutRedirect(fetcher,url,{signal:AbortSignal.timeout(15000)});
   if(!response.ok||!response.body)throw Error();
   const reader=response.body.getReader(),chunks=[];let size=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>file.size){await reader.cancel();throw Error();}chunks.push(value);}}
   finally{reader.releaseLock();}
   if(size!==file.size)throw Error();
   const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
   const after=await context();if(before.tmidNumber!==after.tmidNumber||before.scopeToken!==after.scopeToken)throw Error();
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('zenith-pilot-scrim:'+i.id))),b=>b.toString(16).padStart(2,'0')).join('').slice(0,32);
   const uploadUuid=[hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20)].join('-');
   const receipt=await archiveScrimRecording(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,scrimId:session,actorTmid:after.tmidNumber,discordUserId:actor,source:'manual',uploadUuid,bytes:bytes.buffer});
   content='Original JSON archived. Receipt: `'+receipt.receiptId+'`. Submit each map or part separately. No competitive credit.';
  }catch{}
  try{await fetchWithoutRedirect(fetcher,'https://discord.com/api/v10/webhooks/'+DISCORD_APPLICATION_ID+'/'+i.token+'/messages/@original',{
   method:'PATCH',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:[]}})
  });}catch{}
 })());
 return Response.json({type:5,data:{flags:64}});
}
