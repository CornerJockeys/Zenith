import {serviceDestinationDefinitions} from "./discord-service-destination-drafts.js";
import {proofConfigured} from "./discord-service-destination-proofs.js";
import {readServiceDestination} from "./discord-service-destination-routing.js";
import {validateWorkerServiceChannel} from "./discord-service-channel-validation.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const fail=x=>{throw Error(x);};
export const serviceActivationConfigured=env=>proofConfigured(env)&&env.ZENITH_SERVICE_CHANNEL_ACTIVATION_ENABLED==="true"&&typeof env.ZENITH_OPS_CHANNEL_CONFIG_TOKEN==="string"&&/^[0-9a-f]{64}$/.test(env.ZENITH_OPS_CHANNEL_CONFIG_TOKEN)&&snow(env.DISCORD_APPLICATION_ID)&&typeof env.DISCORD_BOT_TOKEN==="string"&&!!env.DISCORD_BOT_TOKEN.trim();
async function pointer(db,l,k){
 const row=await db.prepare("SELECT setting_json FROM league_settings WHERE league_id=? AND setting_key=?").bind(l,"discord.service_destination.active."+k).first();
 if(!row)return {raw:null,revision:0};
 try{const r=JSON.parse(row.setting_json);return {raw:row.setting_json,revision:Number.isSafeInteger(r)&&r>0?r:null};}catch{return {raw:row.setting_json,revision:null};}
}
export async function readServiceActive(db,l,k){
 const before=await pointer(db,l,k),route=await readServiceDestination(db,l,k,"ops"),after=await pointer(db,l,k);
 if(before.raw!==after.raw)fail("destination_revision_conflict");
 return {revision:before.revision,source:before.revision===0?"platform_legacy":route.state==="candidate"||route.state==="disabled"?"activated_revision":"unavailable",state:route.state,channelId:route.channelId??null,mode:route.mode??null,scope:route.scope??null};
}
export async function activateServiceDestination(env,db,a,b,recheck=async()=>true,{validate=validateWorkerServiceChannel,clock=()=>Math.floor(Date.now()/1000)}={}){
 if(!serviceActivationConfigured(env))fail("destination_validation_unavailable");
 if(typeof a?.leagueId!=="string"||!a.leagueId||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!=="confirm,expectedActiveRevision,expectedDraftRevision,key,proofId"||b.confirm!==true||!uuid(b.proofId)||!Number.isSafeInteger(b.expectedActiveRevision)||b.expectedActiveRevision<0||!Number.isSafeInteger(b.expectedDraftRevision)||b.expectedDraftRevision<=b.expectedActiveRevision)fail("invalid_destination_activation");
 const l=a.leagueId,k=b.key,d=serviceDestinationDefinitions().find(x=>x.key===k);
 if(!d)fail("invalid_destination_activation");
 const s=await pointer(db,l,k),row=await db.prepare("SELECT * FROM discord_service_destination_drafts WHERE league_id=? AND destination_key=? ORDER BY revision DESC LIMIT 1").bind(l,k).first();
 if(s.revision!==b.expectedActiveRevision||row?.revision!==b.expectedDraftRevision||row.guild_id!==d.guildId||row.legacy_channel_id!==d.legacyChannelId)fail("destination_revision_conflict");
 if(s.revision>0&&(await readServiceDestination(db,l,k,"ops")).state!=="candidate"&&(await readServiceDestination(db,l,k,"ops")).state!=="disabled")fail("destination_revision_conflict");
 const channelId=row.mode==="assigned"?row.channel_id:row.mode==="legacy"?d.legacyChannelId:null;
 if(!["assigned","legacy","disabled"].includes(row.mode)||(row.mode==="assigned"&&!snow(channelId))||(row.mode!=="assigned"&&row.channel_id!==null))fail("destination_validation_unavailable");
 const proof=await db.prepare("SELECT * FROM discord_service_destination_proofs WHERE league_id=? AND proof_id=?").bind(l,b.proofId).first(),now=clock();
 if(!proof||proof.state!=="verified"||proof.destination_key!==k||proof.revision!==row.revision||proof.guild_id!==d.guildId||proof.channel_id!==channelId||proof.mode!==row.mode||proof.ops_application_id!==env.ZENITH_OPS_DISCORD_APPLICATION_ID||proof.actor_tmid_number!==a.actorTmidNumber||proof.completed_at>now||proof.expires_at<=now)fail("destination_proof_required");
 let workerApp=null;
 if(d.consumers.includes("worker")){
  const v=await validate(env,k,channelId);
  if(v?.applicationId!==env.DISCORD_APPLICATION_ID||v?.guildId!==d.guildId||v?.channelId!==channelId)fail("destination_application_mismatch");
  workerApp=v.applicationId;
 }
 if(!await recheck())fail("league_admin_required");
 const at=clock();
 if(at>=proof.expires_at)fail("destination_proof_required");
 try{
  await db.prepare("INSERT INTO discord_service_destination_activations(activation_id,proof_id,league_id,destination_key,previous_revision,revision,expected_active_json,guild_id,legacy_channel_id,channel_id,mode,ops_application_id,worker_application_id,actor_tmid_number,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),proof.proof_id,l,k,s.revision,row.revision,s.raw,d.guildId,d.legacyChannelId,channelId,row.mode,proof.ops_application_id,workerApp,a.actorTmidNumber,at).run();
 }catch(e){if(String(e?.message).includes("destination_revision_conflict")||String(e?.message).includes("UNIQUE constraint"))fail("destination_revision_conflict");throw e;}
 return {activatedRevision:row.revision,active:await readServiceActive(db,l,k)};
}
