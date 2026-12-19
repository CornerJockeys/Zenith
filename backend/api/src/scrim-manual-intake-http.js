// Called only after trusted coordinator bearer authentication. No public route.
import {readRecordingBytes} from "./recorder-intake-http.js";
import {archiveScrimRecording} from "./scrim-recording-intake.js";
import {readScrimParticipantContext} from "./scrim-participant-context.js";
import {readOwnedReceiptStatus} from "./owned-receipt-status.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const fail=(error,status)=>reply({error},status);
const validActor=(tmidNumber,discordUserId)=>Number.isSafeInteger(tmidNumber)&&tmidNumber>0&&typeof discordUserId==="string"&&/^\d{5,32}$/.test(discordUserId);
export async function handleManualScrimUpload(request,url,env,leagueId,scrimId){
 const db=env.OPS_CONTROL_DB,bucket=env.RECORDINGS_BUCKET;
 if(!bucket)return fail("recording_storage_unavailable",503);
 if(url.search)return fail("invalid_recording_query",400);
 const tmidNumber=Number(request.headers.get("x-scrim-tmid")),discordUserId=request.headers.get("x-scrim-discord-actor"),uploadUuid=request.headers.get("x-recording-id")??"";
 if(!validActor(tmidNumber,discordUserId)||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(uploadUuid))return fail("invalid_recording_metadata",400);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??""))return fail("json_recording_required",415);
 const scope={leagueId,scrimId,tmidNumber,discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"};
 try{
  const first=await readScrimParticipantContext(db,scope);if(first.status==="cancelled")return fail("session_not_found",404);
  let bytes;try{bytes=await readRecordingBytes(request);}catch(e){return fail(e.message==="attachment_too_large"?"attachment_too_large":"invalid_recording_body",e.message==="attachment_too_large"?413:400);}
  const current=await readScrimParticipantContext(db,scope);if(current.status==="cancelled")return fail("session_not_found",404);
  if(first.scopeToken!==current.scopeToken||first.seasonId!==current.seasonId)return fail("scrim_context_changed",409);
  const receipt=await archiveScrimRecording(db,bucket,{leagueId,scrimId,actorTmid:tmidNumber,discordUserId,source:"manual",uploadUuid,bytes});
  return reply({status:"archived",sessionId:scrimId,...receipt,processing:"queued"});
 }catch(e){
  if(["scrim_context_not_found","scrim_submission_not_authorized"].includes(e.message))return fail("session_not_found",404);
  if(["scrim_context_changed","retry_identity_conflict","archive_evidence_conflict"].includes(e.message))return fail("recording_context_conflict",409);
  return fail("recording_upload_not_confirmed",503);
 }
}
export async function readCoordinatorScrimReceipt(url,env,leagueId,receiptId,body){
 if(url.search||!/^[a-f0-9]{64}$/.test(receiptId)||Object.keys(body).sort().join(",")!=="discordUserId,tmidNumber"||!validActor(body.tmidNumber,body.discordUserId))return fail("invalid_receipt_scope",400);
 const db=env.OPS_CONTROL_DB;
 try{
  const row=await db.prepare("SELECT r.scrim_id FROM scrim_recording_receipts r JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number WHERE r.league_id=? AND r.receipt_id=? AND r.tmid_number=? AND p.discord_user_id=?").bind(leagueId,receiptId,body.tmidNumber,body.discordUserId).first();
  if(!row)return fail("receipt_not_found",404);
  return reply(await readOwnedReceiptStatus(db,env.RECORDINGS_BUCKET,{leagueId,sessionType:"scrims",sessionId:row.scrim_id,receiptId,tmidNumber:body.tmidNumber,discordUserId:body.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"}));
 }catch(e){if(["receipt_not_found","registered_player_required"].includes(e.message))return fail("receipt_not_found",404);if(e.message==="receipt_status_context_changed")return fail(e.message,409);return fail("receipt_status_unavailable",503);}
}
