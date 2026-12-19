// Bounded, restart-safe housekeeping. Expiry never assigns an NCP or changes the original week.
export async function expireScheduleProposals(db,leagueId,now=Math.floor(Date.now()/1000)){
 if(!db)return {expired:0};
 const {results}=await db.prepare("SELECT p.proposal_id,p.match_id FROM match_schedule_proposals p JOIN matches m ON m.league_id=p.league_id AND m.match_id=p.match_id WHERE p.league_id=? AND p.status='open' AND (p.proposed_start_at<=? OR p.base_schedule_version<>m.schedule_version OR m.status IN('played','cancelled') OR EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)) ORDER BY p.proposed_start_at,p.proposal_id LIMIT 40").bind(leagueId,now).all();
 let expired=0;
 for(const p of results??[]){
  const changes=await db.batch([
   db.prepare("UPDATE match_schedule_proposals SET status='superseded',resolved_at=?,resolution_note='Proposal expired or schedule no longer current' WHERE league_id=? AND proposal_id=? AND status='open' AND EXISTS(SELECT 1 FROM matches m WHERE m.league_id=match_schedule_proposals.league_id AND m.match_id=match_schedule_proposals.match_id AND (match_schedule_proposals.proposed_start_at<=? OR match_schedule_proposals.base_schedule_version<>m.schedule_version OR m.status IN('played','cancelled') OR EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)))").bind(now,leagueId,p.proposal_id,now),
   db.prepare("UPDATE matches SET status='unscheduled',updated_at=? WHERE league_id=? AND match_id=? AND status='proposal_open' AND scheduled_start_at IS NULL AND NOT EXISTS(SELECT 1 FROM match_schedule_proposals q WHERE q.league_id=matches.league_id AND q.match_id=matches.match_id AND q.status='open' AND q.base_schedule_version=matches.schedule_version AND q.proposed_start_at>?) AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=matches.league_id AND o.match_id=matches.match_id)").bind(now,leagueId,p.match_id,now)
  ]);
  expired+=Number(changes[0]?.meta?.changes??0);
 }
 return {expired};
}
