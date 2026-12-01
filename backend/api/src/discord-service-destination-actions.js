import {serviceActivationConfigured} from "./discord-service-destination-activation.js";
import {readServiceDestination} from "./discord-service-destination-routing.js";
import {getPlayerIdentityByTmid} from "./player-identity.js";
import {hasLeagueAdminAuthority} from "./staff-access.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const secret=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const fail=x=>{throw Error(x);};
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const equal=(a,b)=>{if(!secret(a)||!secret(b))return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
export const serviceActionsConfigured=env=>serviceActivationConfigured(env)&&secret(env.ZENITH_OPS_CHANNEL_ACTION_TOKEN)&&![env.ZENITH_OPS_CHANNEL_CONFIG_TOKEN,env.ZENITH_OPS_CHANNEL_PROOF_TOKEN,env.ZENITH_BOT_SERVICE_TOKEN].includes(env.ZENITH_OPS_CHANNEL_ACTION_TOKEN);
const dto=(x,now)=>({actionId:x.action_id,key:x.destination_key,revision:x.revision,kind:x.kind,channelId:x.channel_id,state:x.state==="claimed"&&x.expires_at<=now?"uncertain":x.state==="queued"&&x.expires_at<=now?"expired":x.state,requestedAt:x.requested_at,completedAt:x.completed_at??null,messageId:x.message_id??null});
const current=async(db,l,x)=>{const r=await readServiceDestination(db,l,x.destination_key,"ops");return r.state==="candidate"&&r.revision===x.revision&&r.scope===x.route_scope&&r.channelId===x.channel_id&&r.guildId===x.guild_id&&r.opsApplicationId===x.application_id;};
const authority=async(db,l,tmid)=>{const p=await getPlayerIdentityByTmid(db,l,tmid);return !!p&&await hasLeagueAdminAuthority(db,l,p.discordUserId);};
export async function readServiceActions(db,l,k,now=Math.floor(Date.now()/1000)){
 const rows=(await db.prepare("SELECT * FROM discord_service_destination_actions WHERE league_id=? AND destination_key=? ORDER BY requested_at DESC,action_id DESC LIMIT 10").bind(l,k).all()).results??[];
 return rows.map(x=>dto(x,now));
}
export async function requestServiceAction(env,db,a,b,recheck=async()=>true,now=Math.floor(Date.now()/1000)){
 if(!serviceActionsConfigured(env))fail("destination_validation_unavailable");
 if(typeof a?.leagueId!=="string"||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!=="confirm,expectedRevision,expectedScope,key,kind"||b.confirm!==true||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<1||typeof b.expectedScope!=="string"||b.expectedScope.length>1024||!["test","panel"].includes(b.kind)||(b.kind==="panel"&&b.key!=="ticket_parent"))fail("invalid_destination_activation");
 const l=a.leagueId,r=await readServiceDestination(db,l,b.key,"ops");
 if(r.state!=="candidate"||r.revision!==b.expectedRevision||r.scope!==b.expectedScope||r.opsApplicationId!==env.ZENITH_OPS_DISCORD_APPLICATION_ID)fail("destination_revision_conflict");
 if(!await recheck())fail("league_admin_required");
 const id=crypto.randomUUID();
 const result=await db.prepare(`INSERT INTO discord_service_destination_actions(action_id,league_id,destination_key,revision,route_scope,guild_id,channel_id,application_id,kind,actor_tmid_number,requested_at,expires_at,state)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'queued' WHERE EXISTS(SELECT 1 FROM league_settings WHERE league_id=? AND setting_key=? AND setting_json=?)
 AND NOT EXISTS(SELECT 1 FROM discord_service_destination_actions x WHERE x.league_id=? AND (x.requested_at>? OR (x.destination_key=? AND ((x.state='queued' AND x.expires_at>?) OR (x.state IN ('claimed','uncertain') AND NOT EXISTS(SELECT 1 FROM discord_delivery_reconciliations r WHERE r.league_id=x.league_id AND r.source='ops_action' AND r.destination_key=x.destination_key AND r.attempt_id=x.action_id AND r.observed_state=x.state AND r.started_at=x.requested_at AND r.attempts=1 AND r.completed_at IS x.completed_at AND (r.disposition='not_found' OR (x.kind='test' AND r.disposition='message_found')))) OR (?='panel' AND x.kind='panel' AND x.state='sent' AND x.channel_id=?)))))`).bind(id,l,b.key,r.revision,r.scope,r.guildId,r.channelId,r.opsApplicationId,b.kind,a.actorTmidNumber,now,now+120,l,"discord.service_destination.active."+b.key,String(r.revision),l,now-60,b.key,now,b.kind,r.channelId).run();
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
    if(c.meta?.changes)return reply({schema:"zenith.ops-channel-action.v1",action:{actionId:x.action_id,key:x.destination_key,revision:x.revision,scope:x.route_scope,guildId:x.guild_id,channelId:x.channel_id,applicationId:x.application_id,kind:x.kind,expiresAt:x.expires_at}});
   }
   return reply({schema:"zenith.ops-channel-action.v1",action:null});
  }
  if(Object.keys(b).sort().join(",")==="actionId,applicationId,operation"&&b.operation==="authorize"&&uuid(b.actionId)){
   const x=await db.prepare("SELECT * FROM discord_service_destination_actions WHERE league_id=? AND action_id=? AND application_id=? AND state='claimed'").bind(l,b.actionId,b.applicationId).first();
   if(!x||x.expires_at<=clock()||!await current(db,l,x)||!await authorized(db,l,x.actor_tmid_number))return reply({error:"destination_revision_conflict"},409);
   return reply({authorized:true});
  }
  if(Object.keys(b).sort().join(",")==="actionId,applicationId,messageId,operation,state"&&b.operation==="finish"&&uuid(b.actionId)&&["sent","failed","uncertain","skipped"].includes(b.state)&&(b.state==="sent"?snow(b.messageId):b.messageId===null)){
   const result=await db.prepare("UPDATE discord_service_destination_actions SET state=?,completed_at=?,message_id=? WHERE league_id=? AND action_id=? AND application_id=? AND state='claimed'").bind(b.state,clock(),b.messageId,l,b.actionId,b.applicationId).run();
   return result.meta?.changes?reply({state:b.state}):reply({error:"destination_revision_conflict"},409);
  }
  return reply({error:"invalid_action"},400);
 }catch{return reply({error:"destination_validation_unavailable"},503);}
}
