import {authenticateActivityRequest} from "./activity-auth.js";
import {LEAGUE_GUILD_ID} from "./discord-platform.js";
import {hasLeagueAdminAuthority} from "./staff-access.js";
import {requireTmidForDiscord} from "./player-identity.js";
import {getLeagueSetting} from "./league-config.js";
import {readServiceDestinationDrafts,saveServiceDestinationDraft} from "./discord-service-destination-drafts.js";
import {requestServiceProof,readServiceProof,proofConfigured} from "./discord-service-destination-proofs.js";
import {serviceActivationConfigured,readServiceActive,activateServiceDestination} from "./discord-service-destination-activation.js";
import {serviceActionsConfigured,readServiceActions,requestServiceAction} from "./discord-service-destination-actions.js";
import {testWorkerServiceDestination} from "./discord-worker-service-tests.js";
import {readDiscordDeliveryReview,reconcileDiscordDelivery} from "./discord-delivery-review.js";
import {readActiveDestination,activateDestination,testActiveDestination} from "./discord-destination-activation.js";
const definitions=Object.freeze({scheduling:"Scheduling",match_day:"Match-day / check-in",recordings:"Recording reminders",results:"Match results / corrections",ncp:"NCP notices"});
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const fail=x=>{throw Error(x);};
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const err=(error,status)=>reply({error},status);
const bits=x=>{if(typeof x!=="string"||!/^\d{1,30}$/.test(x))fail("destination_validation_unavailable");return BigInt(x);};
const current=(db,l,k)=>db.prepare("SELECT * FROM discord_destination_drafts WHERE league_id=? AND destination_key=? ORDER BY revision DESC LIMIT 1").bind(l,k).first();
const legacy=async(db,l)=>{const v=await getLeagueSetting(db,l,"discord.channel.scheduling");return snow(v)?v:null;};
const dto=(key,row)=>({key,label:definitions[key],revision:row?.revision??0,mode:row?.mode??"inherit",channelId:row?.channel_id??null,channelName:row?.channel_name??null,validatedAt:row?.recorded_at??null});
export async function readDestinationDrafts(db,leagueId){
 const rows=await Promise.all(Object.keys(definitions).map(async k=>({...dto(k,await current(db,leagueId,k)),active:await readActiveDestination(db,leagueId,k)})));
 return {schema:"zenith.discord-destination-drafts.v1",guildId:LEAGUE_GUILD_ID,legacySchedulingChannelId:await legacy(db,leagueId),applied:false,destinations:rows};
}
// Validate the exact Worker bot and effective channel permissions. Restricted
// staff/private/thread routes are deliberately not in this allowlist.
export async function validateOperationalChannel(env,id,lookup=null,{threads=false}={}){
 const appId=env.DISCORD_APPLICATION_ID,token=env.DISCORD_BOT_TOKEN;
 if(!snow(id)||!snow(LEAGUE_GUILD_ID)||!snow(appId)||typeof token!=="string"||!token)fail("destination_validation_unavailable");
 const get=lookup??(async path=>{const r=await fetch("https://discord.com/api/v10"+path,{headers:{Authorization:"Bot "+token},redirect:"error",signal:AbortSignal.timeout(7000)});if(!r.ok)fail("destination_validation_unavailable");return r.json();});
 const [app,bot,channel]=await Promise.all([get("/oauth2/applications/@me"),get("/users/@me"),get("/channels/"+id)]);
 if(app?.id!==appId||bot?.bot!==true||!snow(bot.id))fail("destination_application_mismatch");
 if(channel?.id!==id||channel.guild_id!==LEAGUE_GUILD_ID||channel.type!==0||typeof channel.name!=="string"||!channel.name||channel.name.length>100||!Array.isArray(channel.permission_overwrites))fail("destination_channel_invalid");
 const [member,roles]=await Promise.all([get("/guilds/"+LEAGUE_GUILD_ID+"/members/"+bot.id),get("/guilds/"+LEAGUE_GUILD_ID+"/roles")]);
 if(member?.user?.id!==bot.id||!Array.isArray(member.roles)||member.roles.some(x=>!snow(x))||!Array.isArray(roles))fail("destination_validation_unavailable");
 const roleIds=new Set([LEAGUE_GUILD_ID,...member.roles]);let permissions=0n;
 for(const roleId of roleIds){const r=roles.find(r=>r.id===roleId);if(!r)fail("destination_validation_unavailable");permissions|=bits(r.permissions);}
 if(!(permissions&8n)){
  const overwrites=channel.permission_overwrites;
  if(overwrites.some(x=>!snow(x?.id)||![0,1].includes(x.type)))fail("destination_validation_unavailable");
  const everyone=overwrites.find(x=>x.type===0&&x.id===LEAGUE_GUILD_ID);if(everyone)permissions=(permissions&~bits(everyone.deny))|bits(everyone.allow);
  let deny=0n,allow=0n;
  for(const x of overwrites)if(x.type===0&&x.id!==LEAGUE_GUILD_ID&&roleIds.has(x.id)){deny|=bits(x.deny);allow|=bits(x.allow);}
  permissions=(permissions&~deny)|allow;
  const own=overwrites.find(x=>x.type===1&&x.id===bot.id);if(own)permissions=(permissions&~bits(own.deny))|bits(own.allow);
  const required=3072n|(threads?((1n<<16n)|(1n<<35n)|(1n<<38n)):0n);
  if((permissions&required)!==required)fail("destination_permissions_missing");
 }
 return {channelName:channel.name,applicationId:appId};
}
export async function saveDestinationDraft(db,a,b,validate,recheck=async()=>true){
 if(!b||Object.keys(b).sort().join(",")!=="channelId,confirm,expectedRevision,key,mode"||!Object.hasOwn(definitions,b.key)||!["inherit","disabled","assigned"].includes(b.mode)||b.confirm!==true||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||(b.mode==="assigned"?!snow(b.channelId):b.channelId!==null))fail("invalid_destination_draft");
 const previous=await current(db,a.leagueId,b.key);if((previous?.revision??0)!==b.expectedRevision)fail("destination_revision_conflict");
 const baseline=await legacy(db,a.leagueId),v=b.mode==="assigned"?await validate(b.channelId):null;
 if(v&&(!snow(v.applicationId)||typeof v.channelName!=="string"||!v.channelName||v.channelName.length>100))fail("destination_validation_unavailable");
 if(!await recheck())fail("league_admin_required");
 if(baseline!==await legacy(db,a.leagueId))fail("destination_revision_conflict");
 const revision=b.expectedRevision+1,now=Math.floor(Date.now()/1000);
 try{await db.prepare("INSERT INTO discord_destination_drafts(league_id,destination_key,revision,mode,channel_id,channel_name,application_id,legacy_channel_id,actor_tmid_number,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,b.key,revision,b.mode,b.channelId,v?.channelName??null,v?.applicationId??null,baseline,a.actorTmidNumber,now).run();}
 catch(e){if(String(e.message).includes("destination_revision_conflict")||(await current(db,a.leagueId,b.key))?.revision>=revision)fail("destination_revision_conflict");throw e;}
 return dto(b.key,{revision,mode:b.mode,channel_id:b.channelId,channel_name:v?.channelName??null,recorded_at:now});
}
export async function handleDiscordDestinationDrafts(request,url,env,leagueId){
 const action=url.pathname==="/api/activity/admin/discord-destination-drafts"?"draft":url.pathname==="/api/activity/admin/discord-destination-activate"?"activate":url.pathname==="/api/activity/admin/discord-destination-test"?"test":url.pathname==="/api/activity/admin/discord-service-destination-drafts"?"service":url.pathname==="/api/activity/admin/discord-service-destination-proof"?"service-proof":url.pathname==="/api/activity/admin/discord-service-destination-activate"?"service-activate":url.pathname==="/api/activity/admin/discord-service-destination-action"?"service-action":url.pathname==="/api/activity/admin/discord-worker-service-test"?"worker-test":url.pathname==="/api/activity/admin/discord-delivery-review"?"delivery-review":url.pathname==="/api/activity/admin/discord-delivery-reconcile"?"delivery-reconcile":null;
 if(!action)return null;
 if((env.ZENITH_COMPETITION_ENVIRONMENT??"production")!=="production")return err("not_found",404);
 if(!(action==="delivery-review"?["GET"]:["draft","service"].includes(action)?["GET","PUT"]:["POST"]).includes(request.method))return err("method_not_allowed",405);
 if(url.search)return err("invalid_destination_draft",400);
 try{
  const auth=await authenticateActivityRequest(request,env,{requireFresh:true});if(!auth.ok)return auth.response;
  const db=env.OPS_CONTROL_DB,id=auth.principal.userId;
  if(auth.principal.guildId!==LEAGUE_GUILD_ID||!await hasLeagueAdminAuthority(db,leagueId,id))return err("league_admin_required",403);
  const identity=await requireTmidForDiscord(db,leagueId,id);if(!identity.ok)return err("league_admin_required",403);
  if(request.method==="GET"){
   if(action==="delivery-review")return reply(await readDiscordDeliveryReview(db,leagueId));
   if(action!=="service")return reply(await readDestinationDrafts(db,leagueId));
   const view=await readServiceDestinationDrafts(db,leagueId);
   return reply({...view,proofConfigured:proofConfigured(env),activationConfigured:serviceActivationConfigured(env),actionsConfigured:serviceActionsConfigured(env),destinations:await Promise.all(view.destinations.map(async d=>({...d,proof:await readServiceProof(db,leagueId,d.key,d.revision),active:await readServiceActive(db,leagueId,d.key),actions:await readServiceActions(db,leagueId,d.key)})))});
  }
  const text=await request.text();if(text.length>2048)return err("invalid_destination_draft",400);
  let body;try{body=JSON.parse(text);}catch{return err("invalid_destination_draft",400);}
  const recheck=async()=>{const p=await requireTmidForDiscord(db,leagueId,id);return p.ok&&p.tmidNumber===identity.tmidNumber&&await hasLeagueAdminAuthority(db,leagueId,id);};
  const actor={leagueId,actorTmidNumber:identity.tmidNumber};
  if(action==="service")return reply({applied:false,destination:await saveServiceDestinationDraft(db,actor,body,recheck)});
  if(action==="service-proof")return reply(await requestServiceProof(env,db,actor,body,recheck));
  if(action==="delivery-reconcile")return reply(await reconcileDiscordDelivery(db,actor,body,recheck));
  if(action==="worker-test")return reply(await testWorkerServiceDestination(env,db,actor,body,recheck));
  if(action==="service-action")return reply(await requestServiceAction(env,db,actor,body,recheck));
  if(action==="service-activate")return reply(await activateServiceDestination(env,db,actor,body,recheck));
  if(action==="activate")return reply(await activateDestination(db,actor,body,id=>validateOperationalChannel(env,id),recheck));
  if(action==="test")return reply(await testActiveDestination(env,db,actor,body,recheck));
  return reply({applied:false,destination:await saveDestinationDraft(db,{leagueId,actorTmidNumber:identity.tmidNumber},body,id=>validateOperationalChannel(env,id),recheck)});
 }catch(e){
  const code=e?.message;
  if(code==="league_admin_required")return err(code,403);
  if(code==="destination_revision_conflict"||code==="destination_proof_required"||code==="destination_action_blocked")return err(code,409);
  if(code==="destination_test_rate_limited")return err(code,429);
  if(["invalid_destination_draft","invalid_destination_activation","destination_channel_invalid","destination_application_mismatch","destination_permissions_missing","destination_privacy_unconfirmed"].includes(code))return err(code,400);
  return err("destination_validation_unavailable",503);
 }
}
