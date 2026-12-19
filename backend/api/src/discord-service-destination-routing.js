import {serviceDestinationDefinitions} from "./discord-service-destination-drafts.js";
import {validateWorkerServiceChannel} from "./discord-service-channel-validation.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const unavailable=()=>({state:"unavailable",channelId:null});
const secret=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const equal=(a,b)=>{if(!secret(a)||!secret(b))return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
// Read the canonical revision pointer, never the latest draft. A candidate is
// configuration, not delivery permission. Every nonzero active revision
// requires a matching immutable activation journal.
export async function readServiceDestination(db,leagueId,key,consumer){
 try{
  const def=serviceDestinationDefinitions().find(d=>d.key===key&&d.consumers.includes(consumer));
  if(!def)return unavailable();
  const setting=await db.prepare("SELECT setting_json FROM league_settings WHERE league_id=? AND setting_key=?").bind(leagueId,"discord.service_destination.active."+key).first();
  let revision=0,mode="legacy",channelId=def.legacyChannelId,opsApplicationId=null,workerApplicationId=null;
  if(setting){
   revision=JSON.parse(setting.setting_json);
   if(!Number.isSafeInteger(revision)||revision<1)return unavailable();
   const row=await db.prepare("SELECT revision,mode,channel_id,guild_id,legacy_channel_id FROM discord_service_destination_drafts WHERE league_id=? AND destination_key=? AND revision=?").bind(leagueId,key,revision).first();
   if(!row||row.revision!==revision||row.guild_id!==def.guildId||row.legacy_channel_id!==def.legacyChannelId||!["legacy","disabled","assigned"].includes(row.mode))return unavailable();
   mode=row.mode;
   if(mode==="assigned"){if(!snow(row.channel_id))return unavailable();channelId=row.channel_id;}
   else if(row.channel_id!==null)return unavailable();
   if(mode==="disabled")channelId=null;
   const audit=await db.prepare("SELECT * FROM discord_service_destination_activations WHERE league_id=? AND destination_key=? AND revision=?").bind(leagueId,key,revision).first();
   if(!audit||audit.guild_id!==def.guildId||audit.legacy_channel_id!==def.legacyChannelId||audit.mode!==mode||audit.channel_id!==channelId||!snow(audit.ops_application_id)||(def.consumers.includes("worker")?!snow(audit.worker_application_id):audit.worker_application_id!==null))return {...unavailable(),state:"locked"};
   opsApplicationId=audit.ops_application_id;workerApplicationId=audit.worker_application_id;
  }
  const scope=JSON.stringify([key,def.guildId,def.legacyChannelId,revision,mode,channelId,opsApplicationId,workerApplicationId]);
  return {key,guildId:def.guildId,revision,mode,channelId,state:channelId?"candidate":"disabled",scope,opsApplicationId,workerApplicationId};
 }catch{return unavailable();}
}
// Dedicated read-only service credential; no actor impersonation, arbitrary
// league, guild, URL, settings dump, or client-supplied consumer scope.
export async function handleOpsServiceDestinationRead(request,url,env,leagueId){
 const prefix="/internal/v1/ops/discord-destinations/";
 if(!url.pathname.startsWith(prefix))return null;
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||!secret(env?.ZENITH_OPS_CHANNEL_CONFIG_TOKEN))return reply({error:"not_found"},404);
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 if(url.search)return reply({error:"invalid_scope"},400);
 if(!equal(request.headers.get("Authorization")?.replace(/^Bearer /,""),env.ZENITH_OPS_CHANNEL_CONFIG_TOKEN)||!request.headers.get("Authorization")?.startsWith("Bearer "))return reply({error:"unauthorized"},401);
 const key=url.pathname.slice(prefix.length);
 if(!serviceDestinationDefinitions().some(d=>d.key===key&&d.consumers.includes("ops")))return reply({error:"not_found"},404);
 const route=await readServiceDestination(env.OPS_CONTROL_DB,leagueId,key,"ops");
 if(route.state==="unavailable"||route.state==="locked"||(route.revision>0&&(env.ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED!=="true"||route.opsApplicationId!==env.ZENITH_OPS_DISCORD_APPLICATION_ID)))return reply({error:"destination_unavailable"},503);
 return reply({schema:"zenith.ops-discord-destination.v1",...route});
}

// Opt-in commissioning only. The old path is unchanged unless the flag is
// deliberately enabled; once enabled there is no stale/static fallback.
export async function resolveWorkerServiceDestination(env,db,leagueId,key,validate=validateWorkerServiceChannel){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED!=="true")return unavailable();
 const before=await readServiceDestination(db,leagueId,key,"worker");
 if(before.revision>0&&before.workerApplicationId!==env.DISCORD_APPLICATION_ID)return unavailable();
 if(before.state==="disabled")return before;
 if(before.state!=="candidate")return unavailable();
 try{
  const proof=await validate(env,key,before.channelId);
  if(proof?.applicationId!==env.DISCORD_APPLICATION_ID||proof?.channelId!==before.channelId||proof?.guildId!==before.guildId)return unavailable();
  const after=await readServiceDestination(db,leagueId,key,"worker");
  if(after.state!=="candidate"||after.scope!==before.scope)return unavailable();
  return {...after,state:"ready"};
 }catch{return unavailable();}
}
