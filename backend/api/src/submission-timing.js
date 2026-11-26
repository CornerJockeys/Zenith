import {getLeagueSetting} from "./league-config.js";
export const DEFAULT_SUBMISSION_WINDOW_SECONDS=300;
export function submissionTiming(receivedAt,completedAt,windowSeconds=DEFAULT_SUBMISSION_WINDOW_SECONDS){
 if(!Number.isSafeInteger(windowSeconds)||windowSeconds<0)throw new TypeError("invalid_submission_window");
 if(!Number.isSafeInteger(receivedAt)||!Number.isSafeInteger(completedAt)||completedAt<=0)return {deadline:null,status:"undetermined"};
 const deadline=completedAt+windowSeconds;
 return {deadline,status:receivedAt>deadline?"late":"within_window"};
}
const scoped="c.league_id=s.league_id AND c.match_id=s.match_id AND c.schedule_version=s.receipt_schedule_version";
const deadline="(SELECT completed_at+window_seconds FROM current_match_completion c WHERE "+scoped+")";
const source="(SELECT source||':'||revision FROM current_match_completion c WHERE "+scoped+")";
const timing="CASE WHEN "+deadline+" IS NULL THEN 'undetermined' WHEN s.created_at>"+deadline+" THEN 'late' ELSE 'within_window' END";
function timingStatement(db,leagueId,matchId){
 return db.prepare("UPDATE match_replay_submissions AS s SET submission_deadline_at="+deadline+",deadline_source="+source+",timing_status="+timing+
 " WHERE s.league_id=? AND s.match_id=? AND (submission_deadline_at IS NOT "+deadline+" OR deadline_source IS NOT "+source+" OR timing_status IS NOT "+timing+")").bind(leagueId,matchId);
}
export async function refreshSubmissionTiming(db,{leagueId,matchId}){
 const result=await timingStatement(db,leagueId,matchId).run();
 const completion=await db.prepare("SELECT completed_at+window_seconds AS deadline FROM current_match_completion WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 return {deadline:completion?.deadline??null,updated:Number(result.meta?.changes??0)};
}
export async function readCompletionState(db,leagueId,matchId){
 const row=await db.prepare("SELECT m.schedule_version,c.revision AS latest_revision,v.completed_at,v.source,v.recorded_at,v.revision,v.window_seconds,v.schedule_version AS completion_schedule_version FROM matches m LEFT JOIN match_completion_observations c ON c.league_id=m.league_id AND c.match_id=m.match_id LEFT JOIN current_match_completion v ON v.league_id=m.league_id AND v.match_id=m.match_id WHERE m.league_id=? AND m.match_id=?").bind(leagueId,matchId).first();
 if(!row)return null;
 return {matchId,scheduleVersion:Number(row.schedule_version),latestRevision:Number(row.latest_revision??0),
  completion:row.revision==null?null:{completed_at:row.completed_at,source:row.source,recorded_at:row.recorded_at,revision:row.revision,window_seconds:row.window_seconds,schedule_version:row.completion_schedule_version}};
}
export async function recordStaffMatchCompletion(db,{leagueId,matchId,actorTmidNumber,completedAt,expectedRevision,expectedScheduleVersion,reason,now=Math.floor(Date.now()/1000)}){
 if(!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1||!Number.isSafeInteger(completedAt)||completedAt<=0||completedAt>now||
 !Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expectedScheduleVersion)||expectedScheduleVersion<0||
 typeof reason!=="string"||!reason.trim()||reason.length>500)throw Error("invalid_completion_request");
 const admin=await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first();
 if(!admin)throw Error("league_admin_required");
 const match=await db.prepare("SELECT status,schedule_version,scheduled_start_at FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match||!["scheduled","played"].includes(match.status)||match.scheduled_start_at==null)throw Error("match_not_completable");
 if(Number(match.schedule_version)!==expectedScheduleVersion)throw Error("completion_schedule_conflict");
 const existing=await db.prepare("SELECT revision,window_seconds,schedule_version FROM match_completion_observations WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(Number(existing?.revision??0)!==expectedRevision)throw Error("completion_revision_conflict");
 const window=(existing?.schedule_version===expectedScheduleVersion?existing.window_seconds:null)??await getLeagueSetting(db,leagueId,"match.submission_window_seconds")??DEFAULT_SUBMISSION_WINDOW_SECONDS;
 if(!Number.isSafeInteger(window)||window<0||window>10000)throw Error("invalid_submission_window");
 const revision=expectedRevision+1;
 const guard="EXISTS(SELECT 1 FROM matches m WHERE m.league_id=? AND m.match_id=? AND m.schedule_version=? AND m.scheduled_start_at=? AND m.status IN('scheduled','played') AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id) AND NOT EXISTS(SELECT 1 FROM match_ncp_cases n WHERE n.league_id=m.league_id AND n.match_id=m.match_id AND n.schedule_version=m.schedule_version AND n.status='pending')) AND EXISTS(SELECT 1 FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active') AND COALESCE((SELECT revision FROM match_completion_observations WHERE league_id=? AND match_id=?),0)=?";
 const statements=[
 db.prepare("INSERT INTO match_completion_history(league_id,match_id,revision,completed_at,source,window_seconds,actor_tmid_number,reason,recorded_at,schedule_version) SELECT ?,?,?,?,'staff_verified',?,?,?,?,? WHERE "+guard)
 .bind(leagueId,matchId,revision,completedAt,window,actorTmidNumber,reason.trim(),now,expectedScheduleVersion,leagueId,matchId,expectedScheduleVersion,match.scheduled_start_at,leagueId,actorTmidNumber,leagueId,matchId,expectedRevision),
 db.prepare("INSERT INTO match_completion_observations(league_id,match_id,completed_at,source,recorded_at,revision,window_seconds,schedule_version) SELECT ?,?,?,'staff_verified',?,?,?,? WHERE changes()=1 ON CONFLICT(league_id,match_id) DO UPDATE SET completed_at=excluded.completed_at,source=excluded.source,recorded_at=excluded.recorded_at,revision=excluded.revision,window_seconds=excluded.window_seconds,schedule_version=excluded.schedule_version WHERE match_completion_observations.revision=?")
 .bind(leagueId,matchId,completedAt,now,revision,window,expectedScheduleVersion,expectedRevision),
 timingStatement(db,leagueId,matchId)
 ];
 const result=await db.batch(statements);
 if(Number(result[0]?.meta?.changes??0)!==1||Number(result[1]?.meta?.changes??0)!==1)throw Error("completion_revision_conflict");
 return {matchId,completedAt,revision,scheduleVersion:expectedScheduleVersion,deadline:completedAt+window,source:"staff_verified"};
}
