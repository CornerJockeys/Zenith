import {handleRecorderReceiptStatus} from "../owned-receipt-status.js";
import {handleRecorderAttribution} from "../submission-attribution.js";
import {handleRecorderDiscovery} from "../session-discovery.js";
import {handleRecorderContext} from "../recorder-context-http.js";
import {expireScheduleProposals} from "../scheduling/maintenance.js";
import {handleCalendarAdmin,handleFixtureDraftAdmin} from "../scheduling/calendar-http.js";
import {inspectSandboxEvidence,verifySandboxReceipt} from "./evidence.js";
import {seedSandboxFixtures,createSandboxRun} from "./fixtures.js";
import {recoverPendingMatchReceipts} from "../replay-recovery.js";
import {parsePendingScrimRecordings} from "../scrim-recording-intake.js";
import {isolatedTestBindings} from "./environment.js";
import {createRecorderPairing,redeemRecorderPairing,handleRecorderDevice,approveRecorderPairing,listRecorderDevices,revokeOwnedRecorderDevice} from "../recorder-pairing.js";
import {recorderAuthLimit,pruneRecorderAuthLimits} from "../recorder-auth-limits.js";
import {handleRecorderIntake} from "../recorder-intake-http.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const digest=async s=>new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
async function authorized(request,secret){
 const token=request.headers.get("authorization")??"";
 if(!token.startsWith("Bearer ")||token.length>512)return false;
 const a=await digest(token.slice(7)),b=await digest(secret);
 let difference=0;for(let i=0;i<a.length;i++)difference|=a[i]^b[i];return difference===0;
}
export async function handleSandboxRecorder(request,url,raw,leagueId,ctx){
 const isolated=isolatedTestBindings(raw);
 const signing=String(raw.TEST_RECORDER_SIGNING_SECRET??"").trim(),operator=String(raw.TEST_RECORDER_OPERATOR_TOKEN??"").trim();
 const commissioned=signing.length>=32&&operator.length>=32&&signing!==operator&&raw.TEST_RECORDER_ENABLED==="true";
 if(url.pathname==="/v1/sandbox/health"&&request.method==="GET")return reply({status:"ok",environment:"testing",commissioned});
 if(!commissioned)return reply({error:"sandbox_not_commissioned"},503);
 const env={...isolated,TM_OPS_SESSION_SIGNING_SECRET:signing};
 try{
  if(url.pathname==="/v1/sandbox/fixtures/new-run"||url.pathname==="/v1/sandbox/fixtures/seed"||url.pathname==="/v1/sandbox/recovery/run"||url.pathname==="/v1/sandbox/scheduling/maintenance"){
   if(!await authorized(request,operator))return reply({error:"unauthorized"},401);
   if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
   if(request.headers.get("X-Zenith-Confirm")!=="true")return reply({error:"confirmation_required"},400);
   if(url.pathname.endsWith("/maintenance"))return reply(await expireScheduleProposals(env.OPS_CONTROL_DB,leagueId));
   if(url.pathname.endsWith("/new-run"))return reply(await createSandboxRun(env,leagueId));
   if(url.pathname.endsWith("/seed"))return reply(await seedSandboxFixtures(env,leagueId));
   const matches=await recoverPendingMatchReceipts(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,leagueId);
   const scrims=await parsePendingScrimRecordings(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,leagueId);
   return reply({status:"ok",matches,scrims});
  }
  const drafts=url.pathname.match(/^\/v1\/sandbox\/fixtures\/(drafts|draft-preview|draft-publish|draft-cancel|import-preview|import|fixture-list|audit|fixture-action|delivery|delivery-retry)$/);
  if(drafts){
   if(!await authorized(request,operator))return reply({error:"unauthorized"},401);
   return handleFixtureDraftAdmin(request,env.OPS_CONTROL_DB,leagueId,900001,drafts[1]);
  }
  const calendar=url.pathname.match(/^\/v1\/sandbox\/seasons\/(sandbox-weekend)\/(calendar|fixtures\/preview|fixtures\/publish|fixtures\/backups|fixtures\/backup-load|fixtures\/backup-compare)$/);
  if(calendar){
   if(!await authorized(request,operator))return reply({error:"unauthorized"},401);
   return handleCalendarAdmin(request,env.OPS_CONTROL_DB,leagueId,calendar[1],900001,calendar[2].split("/").pop());
  }
  const verify=url.pathname.match(/^\/v1\/sandbox\/evidence\/(matches|scrims)\/(sandbox-[A-Za-z0-9-]{1,100})\/receipts\/([A-Za-z0-9-]{1,120})$/);
  if(verify){
   if(!await authorized(request,operator))return reply({error:"unauthorized"},401);
   if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
   const result=await verifySandboxReceipt(env,leagueId,verify[1],verify[2],verify[3]);
   return result?reply(result):reply({error:"receipt_not_found"},404);
  }
  const evidence=url.pathname.match(/^\/v1\/sandbox\/evidence\/(matches|scrims)\/(sandbox-[A-Za-z0-9-]{1,100})$/);
  if(evidence){
   if(!await authorized(request,operator))return reply({error:"unauthorized"},401);
   if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
   const result=await inspectSandboxEvidence(env,leagueId,evidence[1],evidence[2]);
   return result?reply(result):reply({error:"fixture_not_found"},404);
  }
  // Operator-only approval for local smoke tests, not a replacement for production Discord OAuth.
  const control=url.pathname.match(/^\/v1\/sandbox\/players\/([0-9]{5,32})\/recorder\/(approve|devices|revoke)$/);
  if(control){
   if(!await authorized(request,operator))return reply({error:"unauthorized"},401);
   const [,actor,action]=control;
   if(action==="devices"&&request.method==="GET")return listRecorderDevices(env,leagueId,actor);
   if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
   if(action==="approve")return approveRecorderPairing(env,leagueId,actor,request.headers.get("X-Zenith-Pairing-Code")??"");
   if(action==="revoke"){
    const id=request.headers.get("X-Zenith-Device-Id")??"";
    if(!/^[0-9a-f]{32}$/.test(id))return reply({error:"invalid_device_id"},400);
    return revokeOwnedRecorderDevice(env,leagueId,actor,id);
   }
   return reply({error:"method_not_allowed"},405);
  }
  if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/context$/.test(url.pathname))return handleRecorderContext(request,url,env,leagueId);
  if(/^\/v1\/recorder\/matches\/[A-Za-z0-9._:-]{1,120}\/attribution$/.test(url.pathname))return handleRecorderAttribution(request,url,env,leagueId);
  if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/receipts\/[A-Za-z0-9._:-]{1,120}$/.test(url.pathname))return handleRecorderReceiptStatus(request,url,env,leagueId);
  if(url.pathname==="/v1/recorder/sessions")return handleRecorderDiscovery(request,url,env,leagueId);
  if(request.method!=="POST")return reply({error:"sandbox_route_not_allowed"},404);
  const redeem=url.pathname.match(/^\/v1\/recorder\/pairings\/([0-9a-f]{32})\/redeem$/);
  const device=url.pathname.match(/^\/v1\/recorder\/devices\/([0-9a-f]{32})\/(renew|revoke)$/);
  const route=url.pathname==="/v1/recorder/pairings"?"create":redeem?"redeem":device?device[2]:null;
  if(route){
   const limited=await recorderAuthLimit(request,env,leagueId,route);if(limited)return limited;
   if(route==="create"){await pruneRecorderAuthLimits(env.OPS_CONTROL_DB);return createRecorderPairing(env,leagueId);}
   if(redeem)return redeemRecorderPairing(request,env,leagueId,redeem[1]);
   return handleRecorderDevice(request,env,leagueId,device[1],device[2]);
  }
  if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/recordings$/.test(url.pathname))
   return handleRecorderIntake(request,url,env,leagueId,ctx);
  return reply({error:"sandbox_route_not_allowed"},404);
 }catch{return reply({error:"sandbox_recorder_unavailable"},503);}
}
