// Operational case persistence. No results publication and no direct Discord calls.
function statusOf(findings) {
  return findings.some(f=>f.severity==="block")?"blocked":findings.length?"review":"pass";
}
export async function recordMatchVerificationCase(db,{leagueId,matchId,verification,reconciliation,ownerDepartment="administration"}) {
  if(!db)throw new TypeError("database_required");
  if(!leagueId||!matchId)throw new TypeError("match_identity_required");
  if(!verification||!reconciliation)throw new TypeError("verification_results_required");
  const findings=[...(verification.findings??[]),...(reconciliation.findings??[])];
  const status=statusOf(findings);
  const now=Math.floor(Date.now()/1000);
  const previous=await db.prepare("SELECT case_id, staff_inbox_item_id, revision FROM match_verification_cases WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  const caseId=previous?.case_id??crypto.randomUUID();
  const inboxId=previous?.staff_inbox_item_id??(status==="pass"?null:crypto.randomUUID());
  const revision=Number(previous?.revision??0)+1;
  await db.prepare(`INSERT INTO match_verification_cases
    (case_id,league_id,match_id,status,config_version,findings_json,reconciliation_json,revision,staff_inbox_item_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(league_id,match_id) DO UPDATE SET
    status=excluded.status,config_version=excluded.config_version,
    findings_json=excluded.findings_json,reconciliation_json=excluded.reconciliation_json,
    revision=excluded.revision,staff_inbox_item_id=excluded.staff_inbox_item_id,updated_at=excluded.updated_at`)
    .bind(caseId,leagueId,matchId,status,verification.configVersion??null,JSON.stringify(findings),JSON.stringify(reconciliation),revision,inboxId,now,now).run();
  if(inboxId&&status!=="pass"){
    const headline=`Verification ${status}: ${matchId}`;
    const summary=`${findings.length} finding(s). ${findings.map(f=>f.code).slice(0,8).join(", ")}`.slice(0,900);
    // Existing inbox item is updated, not multiplied by repeated parser/verifier runs.
    await db.prepare(`INSERT INTO staff_inbox_items
      (item_id,league_id,category,owner_department,minimum_position,urgency,status,entity_type,entity_id,title,summary,created_at,updated_at)
      VALUES(?,?,'system',?,'member',?,'open','match_verification',?,?,?,?,?)
      ON CONFLICT(item_id) DO UPDATE SET title=excluded.title,summary=excluded.summary,urgency=excluded.urgency,updated_at=excluded.updated_at`)
      .bind(inboxId,leagueId,ownerDepartment,status==="blocked"?"high":"normal",matchId,headline,summary,now,now).run();
  }else if(previous?.staff_inbox_item_id&&status==="pass"){
    await db.prepare(`UPDATE staff_inbox_items SET status='resolved',resolution_note='Verification findings cleared',resolved_at=?,updated_at=? WHERE item_id=? AND status IN ('open','waiting','escalated')`)
      .bind(now,now,previous.staff_inbox_item_id).run();
  }
  return {caseId,matchId,status,revision,staffInboxItemId:inboxId,findingsCount:findings.length};
}
