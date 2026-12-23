// Dedicated administrator-only bridge. No player commands, production records,
// or production DB bindings cross into the isolated testing Worker.
import {readFfaConfig,recordFfaConfig} from "./scrim-ffa-config.js";
import {getLeagueSetting} from "../league-config.js";
import {readPanelJson} from "./panel-http.js";
import {fetchWithoutRedirect} from "./no-redirect-fetch.js";
const PATH="/v1/sandbox/admin/scrim-operational-state";
const KEY="scrim.operational_state";
const states=["enabled","paused","disabled"];
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const validSecret=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
function secretFor(env){
 const s=env.TEST_SCRIM_ADMIN_SECRET;
 if(!validSecret(s)||[env.TEST_PANEL_SERVICE_SECRET,env.TEST_RECORDER_OPERATOR_TOKEN,env.TEST_RECORDER_SIGNING_SECRET,env.TEST_SCRIM_COORDINATOR_TOKEN,env.SCRIM_COORDINATOR_TOKEN,env.TEST_SCRIM_COMMAND_BRIDGE_TOKEN].includes(s))return null;
 return s;
}
async function equal(a,b){
 const hash=async s=>new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
 const [x,y]=await Promise.all([hash(a),hash(b)]);let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;
}
export const BETA_SCRIM_SETTING="scrim.beta_operational_state";
export async function handleSandboxScrimAdmin(request,url,raw,env,leagueId){
 if(url.pathname!==PATH)return null;
 const secret=secretFor(raw);
 if(!secret||raw.ZENITH_COMPETITION_ENVIRONMENT!=="testing"||raw.OPS_CONTROL_DB||raw.RECORDINGS_BUCKET||
 !raw.TEST_CONTROL_DB||!raw.TEST_RECORDINGS_BUCKET||env.OPS_CONTROL_DB!==raw.TEST_CONTROL_DB||env.RECORDINGS_BUCKET!==raw.TEST_RECORDINGS_BUCKET||env.ZENITH_COMPETITION_ENVIRONMENT!=="testing")return reply({error:"unavailable"},503);
 const token=request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
 if(!token||!await equal(token,secret))return reply({error:"unauthorized"},401);
 if(request.method!=="POST"||url.search||request.headers.get("content-type")!=="application/json")return reply({error:"invalid_request"},400);
 let b;try{b=await readPanelJson(request,16384);}catch{return reply({error:"invalid_request"},400);}
 if(!b||typeof b!=="object"||Array.isArray(b)||b.leagueId!==leagueId||
 typeof b.actor!=="string"||!/^\d{17,20}$/.test(b.actor)||!Number.isSafeInteger(b.productionTmid)||b.productionTmid<1||
 !Number.isSafeInteger(b.issuedAt)||Math.abs(Math.floor(Date.now()/1000)-b.issuedAt)>30||
 !["read","write","read-ffa","write-ffa"].includes(b.action)||Object.keys(b).sort().join(",")!==(b.action==="write"?"action,actor,issuedAt,leagueId,productionTmid,value":b.action==="write-ffa"?"action,actor,input,issuedAt,leagueId,productionTmid":"action,actor,issuedAt,leagueId,productionTmid")||
 (b.action==="write"&&!states.includes(b.value)))return reply({error:"invalid_request"},400);
 try{
  const db=env.OPS_CONTROL_DB;
  if(b.action==='read-ffa'||b.action==='write-ffa'){
   const result=b.action==='read-ffa'?await readFfaConfig(db,leagueId):await recordFfaConfig(db,leagueId,{actor:b.actor,productionTmid:b.productionTmid,technicalActor:Number(raw.TEST_SCRIM_CONFIG_ACTOR_TMID),input:b.input});
   return reply({...result,commissioned:raw.TEST_SCRIM_FFA_ENABLED==='true'});
  }
  if(b.action==="write"){
   const now=Math.floor(Date.now()/1000);
   // Production TMIDs are not sandbox player IDs. Keep the actor in the
   // audit event, never in the sandbox player's foreign-key column.
   await db.batch([
    db.prepare("INSERT INTO league_settings (league_id,setting_key,setting_json,updated_by_tmid_number,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json,updated_by_tmid_number=excluded.updated_by_tmid_number,updated_at=excluded.updated_at").bind(leagueId,KEY,JSON.stringify(b.value),null,now),
    db.prepare("INSERT INTO ops_audit_events (event_id,league_id,event_type,event_at,actor_discord_user_id,source,request_json,result_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),leagueId,"admin.scrim.operational_state_changed",now,b.actor,"activity.testing",JSON.stringify({value:b.value,productionTmid:b.productionTmid}),JSON.stringify({status:"ok"}),now)
   ]);
  }
  const state=await getLeagueSetting(db,leagueId,KEY);
  return reply({environment:"testing",leagueId,state:states.includes(state)?state:"disabled"});
 }catch(e){const code=e?.message;if(["invalid_scrim_ffa_config","invalid_scrim_scoring_policy","invalid_scrim_validity_policy"].includes(code))return reply({error:code},400);if(code==='scrim_ffa_config_changed')return reply({error:code},409);return reply({error:"unavailable"},503);}
}

// Caller must first authenticate the League Admin in the production Activity.
export async function sandboxScrimAdmin(env,leagueId,actor,productionTmid,value){
 const secret=secretFor(env);
 if(env.ZENITH_COMPETITION_ENVIRONMENT!=="production"||!env.OPS_CONTROL_DB||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||!secret||typeof env.TEST_PANEL_SANDBOX?.fetch!=="function")return null;
 const action=value===undefined?"read":"write";
 if(action==="write"&&!states.includes(value))return null;
 try{
  const response=await fetchWithoutRedirect((url,init)=>env.TEST_PANEL_SANDBOX.fetch(url,init),"https://zenith-api-test.zenithtrackmania.workers.dev"+PATH,{
   method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret},signal:AbortSignal.timeout(8000),
   body:JSON.stringify({action,leagueId,actor,productionTmid,issuedAt:Math.floor(Date.now()/1000),...(action==="write"?{value}:{})})
  });
  if(!response.ok)return null;
  const result=await readPanelJson(response);
  return result?.environment==="testing"&&result.leagueId===leagueId&&states.includes(result.state)&&(action==="read"||result.state===value)?result.state:null;
 }catch{return null;}
}

export async function sandboxFfaConfigAdmin(env,leagueId,actor,productionTmid,input){
 const secret=secretFor(env);
 if(env.ZENITH_COMPETITION_ENVIRONMENT!=="production"||!env.OPS_CONTROL_DB||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||!secret||typeof env.TEST_PANEL_SANDBOX?.fetch!=="function")throw Error("unavailable");
 const action=input===undefined?"read-ffa":"write-ffa";
 const r=await fetchWithoutRedirect((url,init)=>env.TEST_PANEL_SANDBOX.fetch(url,init),"https://zenith-api-test.zenithtrackmania.workers.dev"+PATH,{
 method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret},signal:AbortSignal.timeout(8000),
 body:JSON.stringify({action,leagueId,actor,productionTmid,issuedAt:Math.floor(Date.now()/1000),...(action==="write-ffa"?{input}:{})})
 });
 const data=await readPanelJson(r,32768);
 if(!r.ok){if(r.status===409)throw Error("scrim_ffa_config_changed");if(r.status===400)throw Error("invalid_scrim_ffa_config");throw Error("unavailable");}
 if(data?.schema!=="zenith.scrim-ffa-configuration.v1"||data.environment!=="testing"||data.leagueId!==leagueId||data.seasonId!=="sandbox-weekend"||data.queueKey!=="development"||!Number.isSafeInteger(data.latestRevision)||typeof data.commissioned!=="boolean")throw Error("unavailable");
 return data;
}
