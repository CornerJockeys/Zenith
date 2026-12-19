// Internal queue primitives. The caller must enforce deployment, parser and league
// approval before entering the queue; claims alone never grant publication authority.
const eligibility="m.status='scheduled' AND s.status='active' AND c.completed_at+c.window_seconds<? AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id) AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id) AND NOT EXISTS(SELECT 1 FROM match_ncp_cases n WHERE n.league_id=m.league_id AND n.match_id=m.match_id AND n.schedule_version=m.schedule_version AND n.status='pending') AND NOT EXISTS(SELECT 1 FROM match_verification_cases v WHERE v.league_id=m.league_id AND v.match_id=m.match_id AND v.staff_inbox_item_id IS NOT NULL)";
const tables=" FROM matches m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id JOIN current_match_completion c ON c.league_id=m.league_id AND c.match_id=m.match_id ";
const delay={published:86400,blocked:300,failed:120,skipped:300,interrupted:120};
export async function claimAutomaticPublicationAttempts(db,leagueId,{now=Math.floor(Date.now()/1000),limit=8}={}){
 if(!Number.isSafeInteger(now)||now<=0)throw TypeError("invalid_automatic_attempt_time");
 const bounded=Math.max(1,Math.min(8,Math.trunc(Number(limit)||8)));
 await db.prepare("UPDATE match_automatic_publication_attempts SET state='interrupted',completed_at=?,next_attempt_at=?,reason_json='[\"lease_expired\"]' WHERE league_id=? AND state='started' AND lease_until<=?").bind(now,now+delay.interrupted,leagueId,now).run();
 const rows=await db.prepare("SELECT m.match_id,m.schedule_version,m.verification_input_revision,COALESCE(last.started_at,0) AS last_attempt"+tables+
 "LEFT JOIN match_automatic_publication_attempts last ON last.attempt_id=(SELECT a.attempt_id FROM match_automatic_publication_attempts a WHERE a.league_id=m.league_id AND a.match_id=m.match_id AND a.schedule_version=m.schedule_version ORDER BY a.started_at DESC,a.rowid DESC LIMIT 1) "+
 "WHERE m.league_id=? AND "+eligibility+" AND NOT EXISTS(SELECT 1 FROM match_automatic_publication_attempts a WHERE a.league_id=m.league_id AND a.match_id=m.match_id AND a.state='started') AND (last.attempt_id IS NULL OR last.input_revision<>m.verification_input_revision OR last.next_attempt_at<=?) ORDER BY last_attempt,c.completed_at,m.match_id LIMIT ?")
 .bind(leagueId,now,now,bounded).all();
 const claimed=[];
 for(const row of rows.results??[]){
  const id=crypto.randomUUID();
  const write=await db.prepare("INSERT OR IGNORE INTO match_automatic_publication_attempts(attempt_id,league_id,match_id,schedule_version,input_revision,started_at,lease_until,state) SELECT ?,m.league_id,m.match_id,m.schedule_version,m.verification_input_revision,?,?,'started'"+tables+"WHERE m.league_id=? AND m.match_id=? AND m.schedule_version=? AND m.verification_input_revision=? AND "+eligibility+" AND NOT EXISTS(SELECT 1 FROM match_automatic_publication_attempts a WHERE a.league_id=m.league_id AND a.match_id=m.match_id AND a.state='started') AND NOT EXISTS(SELECT 1 FROM match_automatic_publication_attempts a WHERE a.league_id=m.league_id AND a.match_id=m.match_id AND a.schedule_version=m.schedule_version AND a.input_revision=m.verification_input_revision AND a.next_attempt_at>?)")
   .bind(id,now,now+900,leagueId,row.match_id,row.schedule_version,row.verification_input_revision,now,now).run();
  if(Number(write.meta?.changes??0)===1)claimed.push({attemptId:id,leagueId,matchId:row.match_id,scheduleVersion:row.schedule_version,inputRevision:row.verification_input_revision});
 }
 return claimed;
}
export async function finishAutomaticPublicationAttempt(db,attempt,{state,reasons=[],now=Math.floor(Date.now()/1000)}){
 if(!Object.hasOwn(delay,state)||state==="interrupted"||!Number.isSafeInteger(now)||!Array.isArray(reasons)||reasons.length>50||reasons.some(r=>typeof r!=="string"||!/^[a-z0-9_]{1,100}$/.test(r)))throw TypeError("invalid_automatic_attempt_result");
 const write=await db.prepare("UPDATE match_automatic_publication_attempts SET state=?,completed_at=?,next_attempt_at=?,reason_json=? WHERE league_id=? AND match_id=? AND attempt_id=? AND state='started' AND lease_until>?").bind(state,now,now+delay[state],JSON.stringify(reasons),attempt.leagueId,attempt.matchId,attempt.attemptId,now).run();
 return Number(write.meta?.changes??0)===1;
}
