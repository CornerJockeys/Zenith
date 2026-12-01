// IE2b.1: read-only operational routing contract. Not wired to delivery or
// exposed as an activation API until the controlled IE2b activation step.
import {getLeagueSettings} from "./league-config.js";
import {validateOperationalChannel} from "./discord-destination-drafts.js";

export const OPERATIONAL_DESTINATIONS=Object.freeze(["scheduling","match_day","recordings","results","ncp"]);
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const keyFor=k=>"discord.destination.active."+k;
const unavailable=()=>({state:"unavailable",channelId:null});
const skipped=reason=>({state:"skipped",channelId:null,reason});

// Active values are internal league_settings revision pointers, never latest
// draft revisions. The generic settings writer does not allow these keys.
async function selected(db,settings,leagueId,key){
 const settingKey=keyFor(key);
 if(!Object.hasOwn(settings,settingKey))return {mode:"inherit",revision:0};
 const revision=settings[settingKey];
 if(!Number.isSafeInteger(revision)||revision<1)return null;
 const row=await db.prepare("SELECT revision,mode,channel_id,application_id FROM discord_destination_drafts WHERE league_id=? AND destination_key=? AND revision=?").bind(leagueId,key,revision).first();
 if(!row||row.revision!==revision||!["inherit","disabled","assigned"].includes(row.mode))return null;
 if(row.mode==="assigned"){
  if(!snow(row.channel_id)||!snow(row.application_id))return null;
 }else if(row.channel_id!==null||row.application_id!==null)return null;
 return {mode:row.mode,revision,channelId:row.channel_id,applicationId:row.application_id};
}

export async function readOperationalDestination(db,leagueId,key){
 if(!OPERATIONAL_DESTINATIONS.includes(key))return unavailable();
 try{
  const settings=await getLeagueSettings(db,leagueId);
  const own=await selected(db,settings,leagueId,key);
  if(!own)return unavailable();
  let effective=own;
  const scope=[key,own];
  if(own.mode==="inherit"&&key!=="scheduling"){
   effective=await selected(db,settings,leagueId,"scheduling");
   if(!effective)return unavailable();
   scope.push(effective);
  }
  if(effective.mode==="disabled")return skipped("destination_disabled");
  if(effective.mode==="assigned")return {state:"candidate",channelId:effective.channelId,applicationId:effective.applicationId,scope:JSON.stringify(scope)};
  const legacy=settings["discord.channel.scheduling"];
  if(legacy==="")return skipped("notification_not_configured");
  if(!snow(legacy))return unavailable();
  scope.push(legacy);
  return {state:"candidate",channelId:legacy,applicationId:null,scope:JSON.stringify(scope)};
 }catch{return unavailable();}
}

// Revalidate even inherited legacy routes. Reject changed route generations
// across the async Discord lookup, and never return a previous destination as
// fallback. This is not an atomic guarantee across a subsequent external POST.
export async function resolveOperationalDestination(env,db,leagueId,key,validate=validateOperationalChannel){
 if((env?.ZENITH_COMPETITION_ENVIRONMENT??"production")!=="production")return unavailable();
 const before=await readOperationalDestination(db,leagueId,key);
 if(before.state!=="candidate")return before;
 try{
  const appId=env?.DISCORD_APPLICATION_ID;
  if(!snow(appId)||(before.applicationId!==null&&before.applicationId!==appId))return unavailable();
  const verified=await validate(env,before.channelId);
  if(verified?.applicationId!==appId)return unavailable();
  const after=await readOperationalDestination(db,leagueId,key);
  if(after.state!=="candidate"||after.channelId!==before.channelId||after.scope!==before.scope||env?.DISCORD_APPLICATION_ID!==appId)return unavailable();
  return {state:"ready",channelId:before.channelId,applicationId:appId,scope:before.scope};
 }catch{return unavailable();}
}
