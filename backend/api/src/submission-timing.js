import {getLeagueSetting} from "./league-config.js";
export const DEFAULT_SUBMISSION_WINDOW_SECONDS=300;
export function submissionTiming(receivedAt,completedAt,windowSeconds=DEFAULT_SUBMISSION_WINDOW_SECONDS){
 if(!Number.isSafeInteger(windowSeconds)||windowSeconds<0)throw new TypeError("invalid_submission_window");
 if(!Number.isSafeInteger(receivedAt)||!Number.isSafeInteger(completedAt)||completedAt<=0)
  return {deadline:null,status:"undetermined"};
 const deadline=completedAt+windowSeconds;
 return {deadline,status:receivedAt>deadline?"late":"within_window"};
}
// Only independently established completion observations are used. Recompute when corrected.
export async function refreshSubmissionTiming(db,{leagueId,matchId}){
 // Read and apply completion in one SQL statement, not a stale JS read followed by a write.
 const result=await db.prepare(`UPDATE match_replay_submissions AS s SET
 submission_deadline_at=(SELECT completed_at+window_seconds FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id),
 deadline_source=(SELECT source||':'||revision FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id),
 timing_status=CASE WHEN NOT EXISTS(SELECT 1 FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id) THEN 'undetermined'
 WHEN s.created_at>(SELECT completed_at+window_seconds FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id) THEN 'late' ELSE 'within_window' END
 WHERE s.league_id=? AND s.match_id=? AND (
 submission_deadline_at IS NOT (SELECT completed_at+window_seconds FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id)
 OR deadline_source IS NOT (SELECT source||':'||revision FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id)
 OR timing_status IS NOT CASE WHEN NOT EXISTS(SELECT 1 FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id) THEN 'undetermined'
 WHEN s.created_at>(SELECT completed_at+window_seconds FROM match_completion_observations c WHERE c.league_id=s.league_id AND c.match_id=s.match_id) THEN 'late' ELSE 'within_window' END)`).bind(leagueId,matchId).run();
 const completion=await db.prepare("SELECT completed_at+window_seconds AS deadline FROM match_completion_observations WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 return {deadline:completion?.deadline??null,updated:Number(result.meta?.changes??0)};
}

export async function recordStaffMatchCompletion(db,{leagueId,matchId,actorTmidNumber,completedAt,expectedRevision,reason,now=Math.floor(Date.now()/1000)}){
 if(!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1||!Number.isSafeInteger(completedAt)||completedAt<=0||completedAt>now||
 !Number.isSafeInteger(expectedRevision)||expectedRevision<0||typeof reason!=="string"||!reason.trim()||reason.length>500)throw Error("invalid_completion_request");
 const admin=await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first();
 if(!admin)throw Error("league_admin_required");
 const match=await db.prepare("SELECT status FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match||!["scheduled","played"].includes(match.status))throw Error("match_not_completable");
 const existing=await db.prepare("SELECT revision,window_seconds FROM match_completion_observations WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(Number(existing?.revision??0)!==expectedRevision)throw Error("completion_revision_conflict");
 const window=existing?.window_seconds??await getLeagueSetting(db,leagueId,"match.submission_window_seconds")??DEFAULT_SUBMISSION_WINDOW_SECONDS;
 if(!Number.isSafeInteger(window)||window<0||window>10000)throw Error("invalid_submission_window");
 const revision=expectedRevision+1;
 // The unique history revision prevents concurrent writers from silently overwriting a correction.
 const statements=[
 db.prepare("INSERT INTO match_completion_history(league_id,match_id,revision,completed_at,source,window_seconds,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,'staff_verified',?,?,?,?)").bind(leagueId,matchId,revision,completedAt,window,actorTmidNumber,reason.trim(),now),
 db.prepare("INSERT INTO match_completion_observations(league_id,match_id,completed_at,source,recorded_at,revision,window_seconds) VALUES(?,?,?,'staff_verified',?,?,?) ON CONFLICT(league_id,match_id) DO UPDATE SET completed_at=excluded.completed_at,source=excluded.source,recorded_at=excluded.recorded_at,revision=excluded.revision,window_seconds=excluded.window_seconds WHERE match_completion_observations.revision=?").bind(leagueId,matchId,completedAt,now,revision,window,expectedRevision),
 db.prepare("UPDATE match_replay_submissions SET submission_deadline_at=?,deadline_source=?,timing_status=CASE WHEN created_at>? THEN 'late' ELSE 'within_window' END WHERE league_id=? AND match_id=?").bind(completedAt+window,"staff_verified:"+revision,completedAt+window,leagueId,matchId)
 ];
 await db.batch(statements);
 return {matchId,completedAt,revision,deadline:completedAt+window,source:"staff_verified"};
}
