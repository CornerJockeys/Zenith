import {authorizeCapabilityRequest} from "./capability-sessions.js";
import {createAuthorizedReplayReceipt,UNCREDITED_CLAIM} from "./match-submission-access.js";
import {MAX_REPLAY_BYTES} from "./replay-r2-archive.js";
import {archiveAuditedMatchReceipt} from "./match-submission-audit.js";
import {archiveScrimRecording} from "./scrim-recording-intake.js";
import {recoverPendingMatchReceipts} from "./replay-recovery.js";

const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const fail=(error,status)=>reply({status:"error",error},status);
const key=/^[A-Za-z0-9._:-]{1,120}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function readRecordingBytes(request){
 const declared=Number(request.headers.get("content-length")??0);
 if(declared>MAX_REPLAY_BYTES)throw new Error("attachment_too_large");
 const reader=request.body?.getReader();
 if(!reader)throw new Error("attachment_empty");
 const chunks=[];let size=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;
   if(size>MAX_REPLAY_BYTES){await reader.cancel();throw new Error("attachment_too_large");}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 if(!size)throw new Error("attachment_empty");
 const bytes=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return bytes.buffer;
}

export async function handleRecorderIntake(request,url,env,leagueId,ctx){
 const receivedAt=Math.floor(Date.now()/1000);
 const route=url.pathname.match(/^\/v1\/recorder\/(matches|scrims)\/([A-Za-z0-9._:-]{1,120})\/recordings$/);
 if(!route)return fail("recorder_route_not_found",404);
 if(request.method!=="POST")return fail("method_not_allowed",405);
 const db=env?.OPS_CONTROL_DB,bucket=env?.RECORDINGS_BUCKET;
 if(!db||!bucket)return fail("recording_storage_unavailable",503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return fail("recorder_device_required",403);
 if(url.search)return fail("invalid_recording_query",400);
 const actor=auth.session.actor;
 if(!Number.isSafeInteger(actor.tmidNumber)||actor.tmidNumber<1)return fail("registered_player_required",403);
 const identity=await db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND discord_user_id=? AND tmid_number=?")
  .bind(leagueId,actor.discordUserId,actor.tmidNumber).first();
 if(!identity)return fail("registered_player_required",403);
 const uploadUuid=request.headers.get("x-recording-id")??"";
 const filename=request.headers.get("x-recording-filename")??"";
 const team=request.headers.get("x-franchise-key")??"";
 if(!uuid.test(uploadUuid)||!filename.toLowerCase().endsWith(".json")||filename.length>255||
   (route[1]==="matches"&&!key.test(team)&&team!==UNCREDITED_CLAIM))return fail("invalid_recording_metadata",400);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??""))return fail("json_recording_required",415);
 let bytes;
 try{bytes=await readRecordingBytes(request);}catch(error){
  return fail(error.message==="attachment_too_large"?"attachment_too_large":"invalid_recording_body",error.message==="attachment_too_large"?413:400);
 }
 try{
  // Recheck after reading the bounded body, before any receipt/archive write.
  const fresh=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");if(!fresh.ok)return fresh.response;
  if(env.ZENITH_COMPETITION_ENVIRONMENT==="testing"){
   const query=route[1]==="matches"?"SELECT season_id FROM matches WHERE league_id=? AND match_id=?":"SELECT season_id FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?";
   const row=await db.prepare(query).bind(leagueId,route[2]).first();
   if(row?.season_id!=="sandbox-weekend")return fail("session_not_found",404);
  }
  if(route[1]==="scrims"){
   const receipt=await archiveScrimRecording(db,bucket,{leagueId,scrimId:route[2],actorTmid:actor.tmidNumber,uploadUuid,bytes,source:"recorder",discordUserId:actor.discordUserId});
   return reply({status:"archived",...receipt,processing:"queued"});
  }
  const receipt=await createAuthorizedReplayReceipt(db,{leagueId,matchId:route[2],discordUserId:actor.discordUserId,franchiseKey:team,filename,source:"recorder",retryKey:uploadUuid,receivedAt});
  if(!receipt.ok)return fail(receipt.reason,receipt.reason==="retry_identity_conflict"?409:403);
  const archive=await archiveAuditedMatchReceipt(db,bucket,{leagueId,matchId:route[2],submissionId:receipt.submissionId,bytes});
  // Durable ack is independent of processing success. Queue only outstanding work.
  await db.prepare("UPDATE match_replay_submissions SET recovery_due_at=? WHERE league_id=? AND submission_id=? AND status NOT IN ('parsed','review') AND recovery_lease IS NULL AND (recovery_due_at IS NULL OR recovery_due_at>?)")
   .bind(Math.floor(Date.now()/1000),leagueId,receipt.submissionId,Math.floor(Date.now()/1000)).run();
  if(ctx?.waitUntil)ctx.waitUntil(recoverPendingMatchReceipts(db,bucket,leagueId).catch(()=>console.error("Recorder processing deferred")));
  return reply({status:"archived",archived:true,receiptId:receipt.submissionId,creditedFranchiseKey:receipt.creditedFranchiseKey,sha256:archive.sha256,byteLength:archive.byteLength,processing:"queued"});
 }catch(error){
  if(["receipt_evidence_conflict","retry_identity_conflict","archive_evidence_conflict"].includes(error.message))return fail("recording_identity_conflict",409);
  if(error.message==="scrim_submission_not_authorized")return fail("scrim_submission_not_authorized",403);
  console.error("Recorder intake unavailable");
  return fail("recording_upload_not_confirmed",503);
 }
}
