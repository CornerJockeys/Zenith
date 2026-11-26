// Deduplicated lifecycle alerts in the existing department inbox.
export async function queueCompetitionLifecycleNotices(env,db,leagueId,{now=Math.floor(Date.now()/1000),limit=12}={}){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.ZENITH_COMPETITION_NOTICES_ENABLED!=="true"||!db)return {queued:0};
 if(!Number.isSafeInteger(limit)||limit<1||limit>30)throw Error("invalid_competition_notice_limit");
 const candidates=(await db.prepare(`SELECT * FROM (
 SELECT 'grace:'||q.displacement_id AS notice_key,q.displacement_id AS entity_id,'reinstatement' AS entity_type,'Reinstatement grace expired' AS title,'TMID '||q.tmid_number||' · '||q.franchise_key||' · '||q.division||'. Review current eligibility and roster capacity; no affiliation was ended.' AS summary,'high' AS urgency,q.grace_deadline AS at
 FROM competition_reinstatement_clearances q JOIN seasons s ON s.league_id=q.league_id AND s.season_id=q.season_id
 WHERE q.league_id=? AND s.status='active' AND q.grace_deadline<=? AND NOT EXISTS(SELECT 1 FROM competition_roster_reinstatements r WHERE r.displacement_id=q.displacement_id)
 UNION ALL
 SELECT 'return:'||r.displacement_id,r.displacement_id,'reinstatement','Player reinstated','TMID '||r.tmid_number||' · '||r.franchise_key||' · '||r.division||' · slot '||r.slot_key||'. Review roster and role synchronization.','normal',r.effective_at FROM competition_roster_reinstatements r WHERE r.league_id=? AND r.effective_at<=?
 UNION ALL
 SELECT 'sub-completion:'||c.signing_transaction_id,c.signing_transaction_id,'substitute_completion','Match-bound substitute completed',c.franchise_key||' · '||c.division||' · match '||c.match_id||'. Review roster and role synchronization.','normal',c.effective_at FROM competition_substitute_completions c WHERE c.league_id=? AND c.effective_at<=?
 ) z WHERE NOT EXISTS(SELECT 1 FROM staff_inbox_items i WHERE i.league_id=? AND i.item_id='competition:'||?||':'||z.notice_key)
 ORDER BY z.at,z.notice_key LIMIT ?`).bind(leagueId,now,leagueId,now,leagueId,now,leagueId,leagueId,limit).all()).results??[];
 let queued=0;
 for(const x of candidates){
  const id="competition:"+leagueId+":"+x.notice_key;
  const w=await db.prepare("INSERT INTO staff_inbox_items(item_id,league_id,category,owner_department,minimum_position,urgency,status,entity_type,entity_id,title,summary,created_at,updated_at) SELECT ?,?,'system','administration','member',?,'open',?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM staff_departments WHERE league_id=? AND department_key='administration' AND status='active') AND (?<>'Reinstatement grace expired' OR NOT EXISTS(SELECT 1 FROM competition_roster_reinstatements WHERE displacement_id=?)) ON CONFLICT(item_id) DO NOTHING").bind(id,leagueId,x.urgency,x.entity_type,x.entity_id,x.title,x.summary,now,now,leagueId,x.title,x.entity_id).run();
  queued+=Number(w.meta?.changes??0);
 }
 return {queued};
}
