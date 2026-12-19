import {archiveRawMatchReceipt} from "./replay-r2-archive.js";
const safeFailure=new Set(["invalid_replay_size","receipt_evidence_conflict","archive_evidence_conflict","archive_receipt_update_failed","submission_receipt_not_found","replay_archive_unavailable"]);
async function record(db,scope,attemptId,kind,details){
 const written=await db.prepare("INSERT INTO match_submission_audit(league_id,match_id,submission_id,kind,attempt_id,recorded_at,details_json) SELECT league_id,match_id,submission_id,?,?,unixepoch(),? FROM match_replay_submissions WHERE league_id=? AND match_id=? AND submission_id=?")
 .bind(kind,attemptId,JSON.stringify(details),scope.leagueId,scope.matchId,scope.submissionId).run();
 if(Number(written.meta?.changes??0)!==1)throw Error("submission_receipt_not_found");
}
// Authenticated intake adapters call this wrapper. A missing terminal event is an
// interrupted/unknown attempt, never proof of a successful or failed upload.
export async function archiveAuditedMatchReceipt(db,bucket,scope){
 const attemptId=crypto.randomUUID();
 await record(db,scope,attemptId,"archive_attempt_started",{byteLength:scope.bytes?.byteLength??null});
 let archived;
 try{archived=await archiveRawMatchReceipt(db,bucket,scope);}
 catch(error){
  await record(db,scope,attemptId,"archive_attempt_failed",{code:safeFailure.has(error?.message)?error.message:"archive_unconfirmed"});
  throw error;
 }
 await record(db,scope,attemptId,"archive_attempt_succeeded",{sha256:archived.sha256,byteLength:archived.byteLength});
 return archived;
}
