export const DEFAULT_SUBMISSION_WINDOW_SECONDS=300;
export function submissionTiming(receivedAt,completedAt,windowSeconds=DEFAULT_SUBMISSION_WINDOW_SECONDS){
 if(!Number.isSafeInteger(windowSeconds)||windowSeconds<0)throw new TypeError("invalid_submission_window");
 if(!Number.isSafeInteger(receivedAt)||!Number.isSafeInteger(completedAt)||completedAt<=0)
  return {deadline:null,status:"undetermined"};
 const deadline=completedAt+windowSeconds;
 return {deadline,status:receivedAt>deadline?"late":"within_window"};
}
// Only independently established completion observations are used. Recompute when corrected.
export async function refreshSubmissionTiming(db,{leagueId,matchId,windowSeconds=DEFAULT_SUBMISSION_WINDOW_SECONDS}){
 if(!Number.isSafeInteger(windowSeconds)||windowSeconds<0)throw new TypeError("invalid_submission_window");
 const completion=await db.prepare("SELECT completed_at,source,revision FROM match_completion_observations WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 const deadline=completion?Number(completion.completed_at)+windowSeconds:null;
 const source=completion?completion.source+":"+completion.revision:null;
 const result=await db.prepare(`UPDATE match_replay_submissions SET submission_deadline_at=?,deadline_source=?,
 timing_status=CASE WHEN ? IS NULL THEN 'undetermined' WHEN created_at>? THEN 'late' ELSE 'within_window' END
 WHERE league_id=? AND match_id=? AND (submission_deadline_at IS NOT ? OR deadline_source IS NOT ? OR timing_status IS NOT
 CASE WHEN ? IS NULL THEN 'undetermined' WHEN created_at>? THEN 'late' ELSE 'within_window' END)`)
 .bind(deadline,source,deadline,deadline,leagueId,matchId,deadline,source,deadline,deadline).run();
 return {deadline,updated:Number(result.meta?.changes??0)};
}
