import {fetchWithoutRedirect} from "./no-redirect-fetch.js";
import {registerPlayer} from "../player-records.js";
import {approveRecorderPairing,normalizeRecorderPairingCode} from "../recorder-pairing.js";
import {readDiscordRecorderValidation} from "../discord-recorder-validation.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const validSecret=s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
async function equal(a,b){
 const hash=async s=>new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
 const [x,y]=await Promise.all([hash(a),hash(b)]);let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0;
}
export async function readPanelJson(response,max=2048){
 const reader=response.body?.getReader();if(!reader)throw Error("missing_body");
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("body_limit");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return JSON.parse(new TextDecoder().decode(bytes));
}
export async function handleSandboxPanel(request,url,raw,env,leagueId,fetcher=fetch){
 if(url.pathname!=="/v1/sandbox/panel")return null;
 if(raw.ZENITH_COMPETITION_ENVIRONMENT!=="testing"||raw.OPS_CONTROL_DB||raw.RECORDINGS_BUCKET||
 env.ZENITH_COMPETITION_ENVIRONMENT!=="testing"||env.OPS_CONTROL_DB!==raw.TEST_CONTROL_DB||env.RECORDINGS_BUCKET!==raw.TEST_RECORDINGS_BUCKET||
 !env.OPS_CONTROL_DB||!env.RECORDINGS_BUCKET)return reply({error:"unavailable"},503);
 const secret=raw.TEST_PANEL_SERVICE_SECRET;
 if(raw.TEST_PANEL_ENABLED!=="true"||!validSecret(secret)||secret===raw.TEST_RECORDER_OPERATOR_TOKEN||secret===raw.TEST_RECORDER_SIGNING_SECRET)return reply({error:"unavailable"},503);
 const token=request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
 if(!token||!await equal(token,secret))return reply({error:"unauthorized"},401);
 if(request.method!=="POST"||url.search||request.headers.get("content-type")!=="application/json")return reply({error:"invalid_request"},400);
 let b;try{b=await readPanelJson(request);}catch{return reply({error:"invalid_request"},400);}
 if(!b||typeof b!=="object"||Array.isArray(b)||typeof b.actor!=="string"||!/^\d{17,20}$/.test(b.actor)||
 !Number.isSafeInteger(b.issuedAt)||Math.abs(Math.floor(Date.now()/1000)-b.issuedAt)>30)return reply({error:"invalid_request"},400);
 const keys={register:["actor","issuedAt","action","name","tmio"],pair:["actor","issuedAt","action","code"],validate:["actor","issuedAt","action"]};
 if(!Object.hasOwn(keys,b.action)||Object.keys(b).length!==keys[b.action].length||!keys[b.action].every(k=>Object.hasOwn(b,k)))return reply({error:"invalid_request"},400);
 try{
  if(b.action==="validate")return reply({environment:"testing",state:(await readDiscordRecorderValidation(env.OPS_CONTROL_DB,leagueId,b.actor)).state});
  if(b.action==="pair"){
   const code=normalizeRecorderPairingCode(b.code);
   if(!code)return reply({error:"invalid_pairing_code"},400);
   const player=await env.OPS_CONTROL_DB.prepare("SELECT membership_status FROM player_records WHERE league_id=? AND discord_user_id=?").bind(leagueId,b.actor).first();
   if(player?.membership_status!=="active")return reply({error:"registered_player_required"},403);
   const r=await approveRecorderPairing(env,leagueId,b.actor,code);
   return r.ok?reply({environment:"testing",status:"approved"}):reply({error:"pairing_not_available"},r.status);
  }
  if(typeof b.name!=="string"||!b.name.trim()||b.name.length>100||typeof b.tmio!=="string"||b.tmio.length>300)return reply({error:"invalid_request"},400);
  const r=await registerPlayer(new Request("https://zenith.internal/v1/players",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({discordId:b.actor,discordName:b.name,tmioLink:b.tmio})}),env,leagueId,b.actor,(url,init)=>fetchWithoutRedirect(fetcher,url,{...init,signal:AbortSignal.timeout(8000)}),{enforceAdmission:false});
  const result=await r.json();
  if(!r.ok)return reply({error:result.error},r.status);
  return reply({environment:"testing",status:"registered",tmid:result.player.tmid,tmName:result.player.tmName},r.status);
 }catch{return reply({error:"unavailable"},503);}
}
