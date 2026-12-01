import {serviceActivationConfigured} from "./discord-service-destination-activation.js";
import {readServiceDestination} from "./discord-service-destination-routing.js";
import {getPlayerIdentityByTmid} from "./player-identity.js";
import {hasLeagueAdminAuthority} from "./staff-access.js";
import {serviceDestinationDefinitions} from "./discord-service-destination-drafts.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const secret=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const fail=x=>{throw Error(x);};
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const equal=(a,b)=>{if(!secret(a)||!secret(b))return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
export const serviceActionsConfigured=env=>serviceActivationConfigured(env)&&secret(env.ZENITH_OPS_CHANNEL_ACTION_TOKEN)&&![env.ZENITH_OPS_CHANNEL_CONFIG_TOKEN,env.ZENITH_OPS_CHANNEL_PROOF_TOKEN,env.ZENITH_BOT_SERVICE_TOKEN].includes(env.ZENITH_OPS_CHANNEL_ACTION_TOKEN);
const dto=(x,now)=>({actionId:x.action_id,key:x.destination_key,revision:x.revision,kind:x.panel_operation??x.kind,channelId:x.target_channel_id??x.channel_id,state:x.state==="claimed"&&x.expires_at<=now?"uncertain":x.state==="queued"&&x.expires_at<=now?"expired":x.state,requestedAt:x.requested_at,completedAt:x.completed_at??null,messageId:x.message_id??null});
const current=async(db,l,x)=>{const r=await readServiceDestination(db,l,x.destination_key,"ops");return r.state==="candidate"&&r.revision===x.revision&&r.scope===x.route_scope&&r.channelId===x.channel_id&&r.guildId===x.guild_id&&r.opsApplicationId===x.application_id;};
const authority=async(db,l,tmid)=>{const p=await getPlayerIdentityByTmid(db,l,tmid);return !!p&&await hasLeagueAdminAuthority(db,l,p.discordUserId);};
export async function readServiceActions(db,l,k,now=Math.floor(Date.now()/1000)){
 const rows=(await db.prepare("SELECT * FROM discord_service_destination_actions WHERE league_id=? AND destination_key=? ORDER BY requested_at DESC,action_id DESC LIMIT 10").bind(l,k).all()).results??[];
 return rows.map(x=>dto(x,now));
}
export async function requestServiceAction(env,db,a,b,recheck=async()=>true,now=Math.floor(Date.now()/1000)){
 const lifecycle=b?.kind==="adopt"||b?.kind==="retire";
 const keys=lifecycle?"confirm,expectedRevision,expectedScope,key,kind,targetChannelId,targetMessageId":"confirm,expectedRevision,expectedScope,key,kind";
 if(!serviceActionsConfigured(env))fail("destination_validation_unavailable");
 if(typeof a?.leagueId!=="string"||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!==keys||b.confirm!==true||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<1||typeof b.expectedScope!=="string"||b.expectedScope.length>1024||!["test","panel","adopt","retire"].includes(b.kind)||(b.kind!=="test"&&b.key!=="ticket_parent")||(lifecycle&&(!snow(b.targetChannelId)||!snow(b.targetMessageId))))fail("invalid_destination_activation");
 const l=a.leagueId,r=await readServiceDestination(db,l,b.key,"ops");
 if(r.state!=="candidate"||r.revision!==b.expectedRevision||r.scope!==b.expectedScope||r.opsApplicationId!==env.ZENITH_OPS_DISCORD_APPLICATION_ID)fail("destination_revision_conflict");
 if(lifecycle){
  if(b.kind==="adopt"&&b.targetChannelId!==r.channelId)fail("destination_revision_conflict");
  if(b.kind==="retire"&&b.targetChannelId!==r.channelId){
   const def=serviceDestinationDefinitions().find(d=>d.key==="ticket_parent");
   const historical=b.targetChannelId===def?.legacyChannelId||await db.prepare("SELECT 1 FROM discord_service_destination_activations WHERE league_id=? AND destination_key=\'ticket_parent\' AND guild_id=? AND channel_id=? AND ops_application_id=? LIMIT 1").bind(l,r.guildId,b.targetChannelId,r.opsApplicationId).first();
   if(!historical)fail("destination_revision_conflict");
  }
 }
 if(!await recheck())fail("league_admin_required");
 const id=crypto.randomUUID();
 const result=await db.prepare(`WITH intent AS (
 SELECT ? AS league_id, ? AS destination_key, ? AS requested_at, ? AS kind, ? AS channel_id, ? AS target_channel_id, ? AS target_message_id
), prior AS (
 SELECT x.*, COALESCE(x.target_channel_id,x.channel_id) AS original_channel,
  COALESCE(x.target_message_id,r.observed_message_id) AS known_target,
  r.disposition
 FROM discord_service_destination_actions x
 JOIN intent i ON i.league_id=x.league_id AND i.destination_key=x.destination_key
 LEFT JOIN discord_delivery_reconciliations r ON r.league_id=x.league_id
  AND r.source='ops_action' AND r.destination_key=x.destination_key AND r.attempt_id=x.action_id
  AND r.observed_state=x.state AND r.started_at=x.requested_at AND r.attempts=1 AND r.completed_at IS x.completed_at
)
INSERT INTO discord_service_destination_actions(action_id,league_id,destination_key,revision,route_scope,guild_id,channel_id,application_id,kind,actor_tmid_number,requested_at,expires_at,state,panel_operation,target_channel_id,target_message_id)
SELECT ?,i.league_id,i.destination_key,?,?,?,i.channel_id,?,?,?,i.requested_at,?,'queued',?,i.target_channel_id,i.target_message_id
FROM intent i
WHERE EXISTS(SELECT 1 FROM league_settings WHERE league_id=i.league_id AND setting_key=? AND setting_json=?)
AND NOT EXISTS(SELECT 1 FROM discord_service_destination_actions x WHERE x.league_id=i.league_id AND x.requested_at>i.requested_at-60)
AND NOT EXISTS(SELECT 1 FROM prior x WHERE x.state='queued' AND x.expires_at>i.requested_at)
AND NOT EXISTS(SELECT 1 FROM prior x WHERE x.state='claimed' AND x.expires_at>i.requested_at-120)
AND NOT EXISTS(
 SELECT 1 FROM prior x
 WHERE x.state IN ('claimed','uncertain')
 AND NOT (COALESCE(x.disposition,'')='not_found' OR (x.kind='test' AND COALESCE(x.disposition,'')='message_found'))
 AND NOT (
  x.kind='panel' AND x.known_target IS NOT NULL AND
  (
   (i.kind IN ('adopt','retire') AND i.target_channel_id=x.original_channel AND i.target_message_id=x.known_target)
   OR EXISTS(SELECT 1 FROM prior y WHERE y.kind='panel' AND y.panel_operation IN ('adopt','retire') AND y.state='sent'
     AND y.requested_at>x.requested_at AND y.target_channel_id=x.original_channel AND y.message_id=x.known_target)
  )
 )
)
AND NOT EXISTS(
 SELECT 1 FROM prior x
 WHERE i.kind='panel' AND x.kind='panel' AND x.state='sent'
 AND COALESCE(x.panel_operation,'publish') IN ('publish','adopt') AND x.original_channel=i.channel_id
 AND NOT EXISTS(SELECT 1 FROM prior y WHERE y.panel_operation='retire' AND y.state='sent'
  AND y.target_channel_id=x.original_channel AND y.message_id=x.message_id AND y.requested_at>x.requested_at)
)
AND NOT EXISTS(
 SELECT 1 FROM prior x
 WHERE i.kind='adopt' AND x.kind='panel' AND x.state='sent'
 AND COALESCE(x.panel_operation,'publish') IN ('publish','adopt') AND x.original_channel=i.channel_id AND x.message_id<>i.target_message_id
 AND NOT EXISTS(SELECT 1 FROM prior y WHERE y.panel_operation='retire' AND y.state='sent'
  AND y.target_channel_id=x.original_channel AND y.message_id=x.message_id AND y.requested_at>x.requested_at)
)`).bind(l,b.key,now,b.kind,r.channelId,lifecycle?b.targetChannelId:null,lifecycle?b.targetMessageId:null,id,r.revision,r.scope,r.guildId,r.opsApplicationId,b.kind==='test'?'test':'panel',a.actorTmidNumber,now+120,lifecycle?b.kind:null,'discord.service_destination.active.'+b.key,String(r.revision)).run();
 if(!result.meta?.changes)fail("destination_action_blocked");
 return {actionId:id,state:"queued"};
}
// Claim is a one-way boundary; even lost claim acknowledgement cannot cause
// an automatic resend. No arbitrary payload, channel or application accepted.
export async function handleOpsServiceAction(request,url,env,l,{clock=()=>Math.floor(Date.now()/1000),authorized=authority}={}){
 if(url.pathname!=="/internal/v1/ops/discord-destination-actions")return null;
 if(!serviceActionsConfigured(env))return reply({error:"not_found"},404);
 if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
 if(url.search)return reply({error:"invalid_scope"},400);
 const auth=request.headers.get("Authorization")??"";
 if(!auth.startsWith("Bearer ")||!equal(auth.slice(7),env.ZENITH_OPS_CHANNEL_ACTION_TOKEN))return reply({error:"unauthorized"},401);
 try{
  const db=env.OPS_CONTROL_DB,raw=await request.text();
  if(raw.length>1024)return reply({error:"invalid_action"},400);
  let b;try{b=JSON.parse(raw);}catch{return reply({error:"invalid_action"},400);}
  if(!b||b.applicationId!==env.ZENITH_OPS_DISCORD_APPLICATION_ID)return reply({error:"invalid_action"},400);
  if(Object.keys(b).sort().join(",")==="applicationId,operation"&&b.operation==="claim"){
   const now=clock(),rows=(await db.prepare("SELECT * FROM discord_service_destination_actions WHERE league_id=? AND state='queued' AND expires_at>? AND application_id=? ORDER BY requested_at,action_id LIMIT 8").bind(l,now,b.applicationId).all()).results??[];
   for(const x of rows){
    if(!await current(db,l,x)||!await authorized(db,l,x.actor_tmid_number)){await db.prepare("UPDATE discord_service_destination_actions SET state='skipped',completed_at=? WHERE league_id=? AND action_id=? AND state='queued'").bind(clock(),l,x.action_id).run();continue;}
    const at=clock();
    const c=await db.prepare("UPDATE discord_service_destination_actions SET state='claimed',claimed_at=? WHERE league_id=? AND action_id=? AND state='queued' AND expires_at>? AND EXISTS(SELECT 1 FROM league_settings WHERE league_id=? AND setting_key=? AND setting_json=?)").bind(at,l,x.action_id,at,l,"discord.service_destination.active."+x.destination_key,String(x.revision)).run();
    if(c.meta?.changes)return reply({schema:"zenith.ops-channel-action.v1",action:{actionId:x.action_id,key:x.destination_key,revision:x.revision,scope:x.route_scope,guildId:x.guild_id,channelId:x.channel_id,applicationId:x.application_id,kind:x.panel_operation??x.kind,targetChannelId:x.target_channel_id??null,targetMessageId:x.target_message_id??null,expiresAt:x.expires_at}});
   }
   return reply({schema:"zenith.ops-channel-action.v1",action:null});
  }
  if(Object.keys(b).sort().join(",")==="actionId,applicationId,operation"&&b.operation==="authorize"&&uuid(b.actionId)){
   const x=await db.prepare("SELECT * FROM discord_service_destination_actions WHERE league_id=? AND action_id=? AND application_id=? AND state='claimed'").bind(l,b.actionId,b.applicationId).first();
   if(!x||x.expires_at<=clock()||!await current(db,l,x)||!await authorized(db,l,x.actor_tmid_number))return reply({error:"destination_revision_conflict"},409);
   return reply({authorized:true});
  }
  if(Object.keys(b).sort().join(",")==="actionId,applicationId,messageId,operation,state"&&b.operation==="finish"&&uuid(b.actionId)&&["sent","failed","uncertain","skipped"].includes(b.state)&&(b.state==="sent"?snow(b.messageId):b.messageId===null)){
   const result=await db.prepare("UPDATE discord_service_destination_actions SET state=?,completed_at=?,message_id=? WHERE league_id=? AND action_id=? AND application_id=? AND state='claimed' AND (?!='sent' OR target_message_id IS NULL OR target_message_id=?)").bind(b.state,clock(),b.messageId,l,b.actionId,b.applicationId,b.state,b.messageId).run();
   return result.meta?.changes?reply({state:b.state}):reply({error:"destination_revision_conflict"},409);
  }
  return reply({error:"invalid_action"},400);
 }catch{return reply({error:"destination_validation_unavailable"},503);}
}
