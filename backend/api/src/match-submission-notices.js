import {notifyMatchSubmissionMissing} from "./match-discord.js";

const MAX_ATTEMPTS=8;
const HORIZON_SECONDS=86400;
const scopeArgs=(leagueId,now)=>[now,leagueId,now,now-HORIZON_SECONDS];
// Shared selection for queueing and pre-delivery recheck. Receipt existence (not
// parse success) suppresses requests to upload again; review is a separate workflow.
// Trusted completion or two distinct opposing confirmations permit a request.
// Only trusted completion permits an overdue notice.
const candidates=String.raw`
 SELECT m.league_id,m.match_id,m.schedule_version,
 CASE side.key WHEN 'home' THEN m.home_team_key ELSE m.away_team_key END AS team_key,
 CASE WHEN c.completed_at IS NOT NULL AND c.completed_at+c.window_seconds<? THEN 'overdue' ELSE 'request' END AS kind,
 c.completed_at+c.window_seconds AS deadline_at
 FROM matches m
 JOIN seasons season ON season.league_id=m.league_id AND season.season_id=m.season_id AND season.status='active'
 CROSS JOIN (SELECT 'home' AS key UNION ALL SELECT 'away') side
 LEFT JOIN current_match_completion c ON c.league_id=m.league_id AND c.match_id=m.match_id
 WHERE m.league_id=? AND m.status='scheduled' AND m.scheduled_start_at<=? AND m.scheduled_start_at>=?
 AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id)
 AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)
 AND NOT EXISTS(SELECT 1 FROM match_ncp_cases n WHERE n.league_id=m.league_id AND n.match_id=m.match_id AND n.schedule_version=m.schedule_version AND n.status='pending')
 AND NOT EXISTS(SELECT 1 FROM match_play_confirmations x WHERE x.league_id=m.league_id AND x.match_id=m.match_id AND x.schedule_version=m.schedule_version AND x.team_key IN(m.home_team_key,m.away_team_key) AND x.response='not_played')
 AND (c.completed_at IS NOT NULL OR EXISTS(
  SELECT 1 FROM match_play_confirmations h JOIN match_play_confirmations a
  ON a.league_id=h.league_id AND a.match_id=h.match_id AND a.schedule_version=h.schedule_version
  WHERE h.league_id=m.league_id AND h.match_id=m.match_id AND h.schedule_version=m.schedule_version
  AND h.team_key=m.home_team_key AND a.team_key=m.away_team_key
  AND h.response='played' AND a.response='played' AND h.actor_tmid_number<>a.actor_tmid_number))
 AND NOT EXISTS(SELECT 1 FROM match_replay_submissions r
  WHERE r.league_id=m.league_id AND r.match_id=m.match_id AND r.receipt_schedule_version=m.schedule_version
  AND r.credited_franchise_key=CASE side.key WHEN 'home' THEN m.home_team_key ELSE m.away_team_key END
  AND r.provenance_version=1 AND r.submitting_tmid_number IS NOT NULL AND r.submitting_discord_id IS NOT NULL)
`;
const keys=row=>[row.league_id,row.match_id,row.schedule_version,row.team_key,row.kind];
const where="league_id=? AND match_id=? AND schedule_version=? AND team_key=? AND kind=?";
export async function processSubmissionNotices(env,db,leagueId,{now=Math.floor(Date.now()/1000),send=null,limit=20}={}){
 const result={queued:0,sent:0,skipped:0,retried:0,failed:0};
 if(!db||env?.ZENITH_COMPETITION_ENVIRONMENT==="testing")return result;
 if(!Number.isSafeInteger(now)||now<=0)throw TypeError("invalid_notice_time");
 const bounded=Math.max(1,Math.min(20,Math.trunc(Number(limit)||20)));
 const insert=await db.prepare("INSERT OR IGNORE INTO match_submission_notices(league_id,match_id,schedule_version,team_key,kind,next_attempt_at,created_at) SELECT c.league_id,c.match_id,c.schedule_version,c.team_key,c.kind,?,? FROM ("+candidates+") c WHERE NOT EXISTS(SELECT 1 FROM match_submission_notices n WHERE n.league_id=c.league_id AND n.match_id=c.match_id AND n.schedule_version=c.schedule_version AND n.team_key=c.team_key AND n.kind=c.kind) ORDER BY c.match_id,c.team_key LIMIT 40")
 .bind(now,now,...scopeArgs(leagueId,now)).run();
 result.queued=Number(insert.meta?.changes??0);
 const exhausted=await db.prepare("UPDATE match_submission_notices SET state='failed',last_error='attempt_limit_reached',completed_at=?,lease_token=NULL,lease_until=NULL WHERE league_id=? AND state='pending' AND attempts>=? AND (lease_until IS NULL OR lease_until<=?)").bind(now,leagueId,MAX_ATTEMPTS,now).run();
 result.failed+=Number(exhausted.meta?.changes??0);
 const due=await db.prepare("SELECT * FROM match_submission_notices WHERE league_id=? AND state='pending' AND attempts<? AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_attempt_at,match_id,team_key,kind LIMIT ?").bind(leagueId,MAX_ATTEMPTS,now,now,bounded).all();
 for(const row of due.results??[]){
  const lease=crypto.randomUUID(),attempt=Number(row.attempts)+1;
  const claim=await db.prepare("UPDATE match_submission_notices SET attempts=attempts+1,lease_token=?,lease_until=? WHERE "+where+" AND state='pending' AND attempts=? AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)")
   .bind(lease,now+120,...keys(row),row.attempts,now,now).run();
  if(!claim.meta?.changes)continue;
  let state="pending",error=null;
  try{
   const current=await db.prepare("SELECT c.deadline_at FROM ("+candidates+") c WHERE c.league_id=? AND c.match_id=? AND c.schedule_version=? AND c.team_key=? AND c.kind=?")
    .bind(...scopeArgs(leagueId,now),...keys(row)).first();
   if(!current){state="skipped";error="superseded_or_not_missing";}
   else{
    const payload={matchId:row.match_id,teamKey:row.team_key,kind:row.kind,scheduleVersion:row.schedule_version,deadlineAt:current.deadline_at??null};
    const notice=send?await send(payload):await notifyMatchSubmissionMissing({...env,SCHEDULE_OUTBOX_DELIVERY:true,OPERATIONAL_DELIVERY_KEY:JSON.stringify(keys(row))},db,leagueId,payload);
    if(notice?.posted)state="sent";
    else if(notice?.skipped){state="skipped";error=notice.error??"notification_not_configured";}
    else error="delivery_failed";
   }
  }catch{error="delivery_failed";}
  if(state==="pending"&&attempt>=MAX_ATTEMPTS)state="failed";
  const finish=await db.prepare("UPDATE match_submission_notices SET state=?,last_error=?,next_attempt_at=?,completed_at=?,lease_token=NULL,lease_until=NULL WHERE "+where+" AND lease_token=?")
   .bind(state,error,now+Math.min(3600,30*2**Math.min(attempt-1,7)),state==="pending"?null:now,...keys(row),lease).run();
  if(finish.meta?.changes)result[state==="pending"?"retried":state]++;
 }
 return result;
}
