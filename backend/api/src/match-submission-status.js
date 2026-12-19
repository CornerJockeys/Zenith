import {readCompletionState} from "./submission-timing.js";
// Operational status, not an assertion that evidence passed the verifier.
export async function readMatchSubmissionStatus(db,leagueId,match,confirmations,now=Math.floor(Date.now()/1000)){
 const teams=[match.home_team_key,match.away_team_key],version=Number(match.schedule_version);
 const played=teams.map(team=>confirmations.find(c=>c.teamKey===team&&c.response==="played"));
 const bothPlayed=played.every(Boolean)&&played[0].actorTmidNumber!==played[1].actorTmidNumber;
 const completion=(await readCompletionState(db,leagueId,match.match_id))?.completion??null;
 const deadline=completion?completion.completed_at+completion.window_seconds:null;
 const rows=await db.prepare("SELECT credited_franchise_key AS team,COUNT(*) AS receipts,SUM(CASE WHEN raw_object_key IS NOT NULL AND raw_archived_at IS NOT NULL THEN 1 ELSE 0 END) AS archived,SUM(CASE WHEN status='parsed' AND raw_object_key IS NOT NULL AND raw_archived_at IS NOT NULL THEN 1 ELSE 0 END) AS parsed,SUM(CASE WHEN status IN('review','failed') THEN 1 ELSE 0 END) AS needs_review FROM match_replay_submissions WHERE league_id=? AND match_id=? AND receipt_schedule_version=? AND provenance_version=1 AND submitting_tmid_number IS NOT NULL AND submitting_discord_id IS NOT NULL AND credited_franchise_key IN (?,?) GROUP BY credited_franchise_key").bind(leagueId,match.match_id,version,...teams).all();
 const result=teams.map(team=>{
  const r=(rows.results??[]).find(x=>x.team===team);
  const receipts=Number(r?.receipts??0),archived=Number(r?.archived??0),parsed=Number(r?.parsed??0),needsReview=Number(r?.needs_review??0);
  return {teamKey:team,receipts,archived,parsed,needsReview,state:parsed?"parsed_pending_verification":needsReview?"needs_review":archived?"archived_pending_processing":receipts?"received_archive_unconfirmed":"missing"};
 });
 const unscoped=await db.prepare("SELECT COUNT(*) AS count FROM match_replay_submissions WHERE league_id=? AND match_id=? AND (receipt_schedule_version IS NULL OR receipt_schedule_version<>?)").bind(leagueId,match.match_id,version).first();
 return {bothPlayed,completion,submissionDeadlineAt:deadline,deadlineState:deadline==null?"undetermined":now>deadline?"elapsed":"open",teams:result,priorOrUnscopedReceipts:Number(unscoped?.count??0)};
}
