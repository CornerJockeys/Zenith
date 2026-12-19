import {serviceDestinationDefinitions} from "./discord-service-destination-drafts.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const secret=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const fail=x=>{throw Error(x);};
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const equal=(a,b)=>{if(!secret(a)||!secret(b))return false;let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
export const proofConfigured=env=>env?.ZENITH_COMPETITION_ENVIRONMENT==="production"&&env.ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED==="true"&&secret(env.ZENITH_OPS_CHANNEL_PROOF_TOKEN)&&snow(env.ZENITH_OPS_DISCORD_APPLICATION_ID)&&env.ZENITH_OPS_CHANNEL_PROOF_TOKEN!==env.ZENITH_OPS_CHANNEL_CONFIG_TOKEN&&env.ZENITH_OPS_CHANNEL_PROOF_TOKEN!==env.ZENITH_BOT_SERVICE_TOKEN;
const latest=(db,l,k)=>db.prepare("SELECT * FROM discord_service_destination_drafts WHERE league_id=? AND destination_key=? ORDER BY revision DESC LIMIT 1").bind(l,k).first();
const defFor=k=>serviceDestinationDefinitions().find(d=>d.key===k&&d.consumers.includes("ops"));
function target(d,row){
 if(!d||!row||row.guild_id!==d.guildId||row.legacy_channel_id!==d.legacyChannelId)return undefined;
 if(row.mode==="disabled"&&row.channel_id===null)return null;
 if(row.mode==="legacy"&&row.channel_id===null)return d.legacyChannelId;
 if(row.mode==="assigned"&&snow(row.channel_id))return row.channel_id;
 return undefined;
}
const dto=(p,now)=>p?{proofId:p.proof_id,revision:p.revision,state:p.expires_at<=now?"expired":p.state,expiresAt:p.expires_at,completedAt:p.completed_at??null}:null;
export async function readServiceProof(db,l,k,revision,now=Math.floor(Date.now()/1000)){
 if(!revision)return null;
 const row=await db.prepare("SELECT * FROM discord_service_destination_proofs WHERE league_id=? AND destination_key=? AND revision=? ORDER BY requested_at DESC,proof_id DESC LIMIT 1").bind(l,k,revision).first();
 return dto(row,now);
}
export async function requestServiceProof(env,db,a,b,recheck=async()=>true,now=Math.floor(Date.now()/1000)){
 if(!proofConfigured(env))fail("destination_validation_unavailable");
 if(typeof a?.leagueId!=="string"||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!b||Object.keys(b).sort().join(",")!=="confirm,expectedRevision,key"||b.confirm!==true||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<1)fail("invalid_destination_draft");
 const d=defFor(b.key),row=d?await latest(db,a.leagueId,b.key):null;
 if(!d)fail("invalid_destination_draft");
 if(row?.revision!==b.expectedRevision)fail("destination_revision_conflict");
 const channelId=target(d,row);
 if(channelId===undefined)fail("destination_revision_conflict");
 if(!await recheck())fail("league_admin_required");
 const id=crypto.randomUUID(),expiry=now+120;
 const result=await db.prepare(`INSERT INTO discord_service_destination_proofs(proof_id,league_id,destination_key,revision,guild_id,channel_id,mode,ops_application_id,actor_tmid_number,requested_at,expires_at,state)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,'pending' WHERE ?=(SELECT MAX(revision) FROM discord_service_destination_drafts WHERE league_id=? AND destination_key=?)
 AND NOT EXISTS(SELECT 1 FROM discord_service_destination_proofs WHERE league_id=? AND requested_at>?)`).bind(id,a.leagueId,d.key,row.revision,d.guildId,channelId,row.mode,env.ZENITH_OPS_DISCORD_APPLICATION_ID,a.actorTmidNumber,now,expiry,row.revision,a.leagueId,d.key,a.leagueId,now-10).run();
 if(!result.meta?.changes){if((await latest(db,a.leagueId,d.key))?.revision!==row.revision)fail("destination_revision_conflict");fail("destination_test_rate_limited");}
 return {proofId:id,revision:row.revision,state:"pending",expiresAt:expiry,completedAt:null};
}
async function currentChallenge(db,l,p){
 const d=defFor(p.destination_key),r=d?await latest(db,l,d.key):null;
 return d&&r?.revision===p.revision&&d.guildId===p.guild_id&&r.mode===p.mode&&target(d,r)===p.channel_id?d:null;
}
// Separate credential from the read-only routing API. OPS can return an
// attestation only for a server-created pending challenge, never edit a route.
export async function handleOpsChannelProof(request,url,env,leagueId,now=Math.floor(Date.now()/1000)){
 if(url.pathname!=="/internal/v1/ops/discord-destination-proofs")return null;
 if(!proofConfigured(env))return reply({error:"not_found"},404);
 if(!["GET","POST"].includes(request.method))return reply({error:"method_not_allowed"},405);
 if(url.search)return reply({error:"invalid_scope"},400);
 const auth=request.headers.get("Authorization")??"";
 if(!auth.startsWith("Bearer ")||!equal(auth.slice(7),env.ZENITH_OPS_CHANNEL_PROOF_TOKEN))return reply({error:"unauthorized"},401);
 try{
  const db=env.OPS_CONTROL_DB;
  if(request.method==="GET"){
   const rows=(await db.prepare("SELECT * FROM discord_service_destination_proofs WHERE league_id=? AND state='pending' AND expires_at>? AND ops_application_id=? ORDER BY requested_at,proof_id LIMIT 8").bind(leagueId,now,env.ZENITH_OPS_DISCORD_APPLICATION_ID).all()).results??[];
   for(const p of rows){
    const d=await currentChallenge(db,leagueId,p);if(!d)continue;
    return reply({schema:"zenith.ops-channel-proof.v1",challenge:{proofId:p.proof_id,key:d.key,revision:p.revision,guildId:d.guildId,channelId:p.channel_id,legacyChannelId:d.legacyChannelId,mode:p.mode,applicationId:p.ops_application_id,expiresAt:p.expires_at}});
   }
   return reply({schema:"zenith.ops-channel-proof.v1",challenge:null});
  }
  const raw=await request.text();if(raw.length>1024)return reply({error:"invalid_proof"},400);
  let b;try{b=JSON.parse(raw);}catch{return reply({error:"invalid_proof"},400);}
  if(!b||Object.keys(b).sort().join(",")!=="applicationId,proofId,verified"||!uuid(b.proofId)||b.applicationId!==env.ZENITH_OPS_DISCORD_APPLICATION_ID||typeof b.verified!=="boolean")return reply({error:"invalid_proof"},400);
  const p=await db.prepare("SELECT * FROM discord_service_destination_proofs WHERE league_id=? AND proof_id=?").bind(leagueId,b.proofId).first();
  if(!p||p.state!=="pending"||p.expires_at<=now||p.ops_application_id!==b.applicationId||!await currentChallenge(db,leagueId,p))return reply({error:"destination_revision_conflict"},409);
  const result=await db.prepare("UPDATE discord_service_destination_proofs SET state=?,completed_at=? WHERE league_id=? AND proof_id=? AND state='pending' AND expires_at>? AND revision=(SELECT MAX(revision) FROM discord_service_destination_drafts WHERE league_id=? AND destination_key=?)").bind(b.verified?"verified":"rejected",now,leagueId,p.proof_id,now,leagueId,p.destination_key).run();
  if(!result.meta?.changes)return reply({error:"destination_revision_conflict"},409);
  return reply({state:b.verified?"verified":"rejected"});
 }catch{return reply({error:"destination_validation_unavailable"},503);}
}
