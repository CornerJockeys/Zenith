import {recoverRawMatchReceipt} from "./replay-r2-archive.js";
import {processStructuredReplaySubmission,evaluateStoredMatchSubmissions} from "./match-submission-processing.js";

const nowSeconds=()=>Math.floor(Date.now()/1000);
export const permanentRecordingError=error=>["invalid_replay_json","invalid_recorder_journal","unsupported_recorder_journal_version","invalid_match_export","invalid_map_rounds","empty_recording","archive_evidence_conflict","receipt_evidence_conflict"].includes(error?.message);
const delay=attempt=>Math.min(86400,300*2**Math.min(attempt,8));

// The due timestamp doubles as the lease expiry. Each claim has its own token.
// No evidence is deleted, and absent raw objects never become successful uploads.
export async function recoverPendingMatchReceipts(db,bucket,leagueId,{now=nowSeconds(),limit=8}={}){
  if(!db||!bucket)return {checked:0,recovered:0};
  const rows=await db.prepare(`SELECT submission_id,match_id,recovery_attempts FROM match_replay_submissions
    WHERE league_id=? AND recovery_due_at IS NOT NULL AND recovery_due_at<=?
    ORDER BY recovery_due_at,submission_id LIMIT ?`).bind(leagueId,now,Math.max(1,Math.min(20,limit))).all();
  let recovered=0,review=0;
  for(const row of rows.results??[]){
    const id=row.submission_id,matchId=row.match_id,lease=crypto.randomUUID();
    const claim=await db.prepare(`UPDATE match_replay_submissions SET recovery_lease=?,recovery_due_at=?
      WHERE league_id=? AND submission_id=? AND recovery_due_at<=?`)
      .bind(lease,now+900,leagueId,id,now).run();
    if(Number(claim.meta?.changes??0)!==1)continue;
    try{
      const raw=await recoverRawMatchReceipt(db,bucket,{leagueId,matchId,submissionId:id});
      if(!raw)throw new Error("raw_not_yet_available");
      const current=await db.prepare(`SELECT status FROM match_replay_submissions WHERE league_id=? AND submission_id=?`).bind(leagueId,id).first();
      if(current?.status!=="parsed"&&current?.status!=="review"){
        let exportData;
        try{exportData=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw.bytes));}catch{throw new Error("invalid_replay_json");}
        if(Array.isArray(exportData?.maps)&&!exportData.maps.length)throw new Error("empty_recording");
        await processStructuredReplaySubmission(db,{leagueId,matchId,submissionId:id,exportData,bucket});
      }
      const evaluation=await evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:false,bucket});
      if(evaluation.verification) await evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:true,bucket});
      await db.prepare(`UPDATE match_replay_submissions SET recovery_due_at=NULL,recovery_lease=NULL
        WHERE league_id=? AND submission_id=? AND recovery_lease=?`).bind(leagueId,id,lease).run();
      recovered++;
    }catch(error){
      if(permanentRecordingError(error)){
        const changed=await db.prepare("UPDATE match_replay_submissions SET status='review',error_code=?,updated_at=?,recovery_due_at=NULL,recovery_lease=NULL WHERE league_id=? AND submission_id=? AND recovery_lease=?").bind(error.message,now,leagueId,id,lease).run();
        review+=Number(changed.meta?.changes??0);
        // Preserve review status even when evidence cannot be parsed. A waiting/blocked case is inspectable.
        try{await evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:true,bucket});}catch{
          await db.prepare("UPDATE match_replay_submissions SET recovery_due_at=? WHERE league_id=? AND submission_id=? AND recovery_lease IS NULL AND status='review'").bind(now+300,leagueId,id).run();
        }
        continue;
      }
      // Keep evidence and receipt intact. Back off instead of hot-looping on a missing upload.
      const attempt=Number(row.recovery_attempts??0)+1;
      await db.prepare(`UPDATE match_replay_submissions SET recovery_attempts=?,recovery_due_at=?,recovery_lease=NULL
        WHERE league_id=? AND submission_id=? AND recovery_lease=?`)
        .bind(attempt,now+delay(attempt),leagueId,id,lease).run();
    }
  }
  return {checked:(rows.results??[]).length,recovered,review};
}
