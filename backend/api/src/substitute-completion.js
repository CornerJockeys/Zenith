import {readCompetitionEvent} from "./league-competition-events.js";
// Completion is prospective at processing time. No signed term or historical
// roster is edited; the immutable completion fact shortens only affiliation.
export async function processMatchBoundSubstituteCompletions(env,db,bucket,leagueId,{now=Math.floor(Date.now()/1000),limit=6}={}){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.ZENITH_AUTO_SUBSTITUTE_COMPLETION_ENABLED!=="true"||!db||!bucket)return {examined:0,ended:0,deferred:0};
 if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error("invalid_substitute_completion_batch");
 const rows=(await db.prepare(`SELECT r.season_id,json_extract(g.value,'$.division') AS division,json_extract(g.value,'$.franchiseKey') AS franchise_key,
 json_extract(x.value,'$.membershipId') AS membership_id,json_extract(x.value,'$.signing.transactionId') AS signing_id,e.event_id,e.match_id,e.schedule_version
 FROM season_division_rosters r JOIN seasons s ON s.league_id=r.league_id AND s.season_id=r.season_id
 JOIN json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.substitutePlayers') x
 JOIN season_roster_memberships a ON a.membership_id=json_extract(x.value,'$.membershipId') AND a.league_id=r.league_id AND a.season_id=r.season_id
 JOIN league_competition_events e ON e.league_id=r.league_id AND e.season_id=r.season_id AND e.match_id=json_extract(x.value,'$.signing.matchId') AND e.schedule_version=json_extract(x.value,'$.signing.scheduleVersion')
 LEFT JOIN substitute_completion_attempts q ON q.signing_transaction_id=json_extract(x.value,'$.signing.transactionId')
 WHERE r.league_id=? AND s.status='active' AND r.revision=(SELECT MAX(revision) FROM season_division_rosters WHERE league_id=r.league_id AND season_id=r.season_id) AND r.effective_at<=?
 AND json_extract(x.value,'$.signing.duration')='match' AND a.status='active' AND a.left_at>? AND a.left_at=json_extract(x.value,'$.signing.expiresAt')
 AND e.scope_origin='at_source' AND e.source_recorded_at BETWEEN e.scheduled_start_at AND ? AND COALESCE(q.next_attempt_at,0)<=?
 AND NOT EXISTS(SELECT 1 FROM competition_substitute_completions z WHERE z.signing_transaction_id=json_extract(x.value,'$.signing.transactionId'))
 ORDER BY COALESCE(q.next_attempt_at,0),e.event_id,signing_id LIMIT ?`).bind(leagueId,now,now,now,now,limit).all()).results??[];
 let ended=0,deferred=0;
 for(const x of rows){
  try{
   const generation=Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(leagueId).first())?.n??0);
   const event=await readCompetitionEvent(db,bucket,{leagueId,eventId:x.event_id});
   if(event.issues.length||event.scope.origin!=="at_source"||event.scope.scheduleVersion!==x.schedule_version)throw Error("substitute_completion_event_unconfirmed");
   await db.prepare("INSERT INTO competition_substitute_completions(signing_transaction_id,league_id,season_id,division,franchise_key,membership_id,event_id,match_id,schedule_version,expected_generation,effective_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(x.signing_id,leagueId,x.season_id,x.division,x.franchise_key,x.membership_id,x.event_id,x.match_id,x.schedule_version,generation,now).run();
   ended++;
  }catch(error){
   const code=String(error?.message??"")==="substitute_completion_event_unconfirmed"?"substitute_completion_event_unconfirmed":"substitute_completion_retry_required";
   await db.prepare("INSERT INTO substitute_completion_attempts(signing_transaction_id,next_attempt_at,last_code) VALUES(?,?,?) ON CONFLICT(signing_transaction_id) DO UPDATE SET next_attempt_at=MAX(next_attempt_at,excluded.next_attempt_at),last_code=excluded.last_code").bind(x.signing_id,now+300,code).run();deferred++;
  }
 }
 return {examined:rows.length,ended,deferred};
}
