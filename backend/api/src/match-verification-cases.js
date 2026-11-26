import {verificationStatus} from "./match-submission-reconciliation.js";
// A missing opposing receipt is a waiting state, not an immediate staff escalation.
const waitingCodes=new Set(["independent_submission_quorum_missing","submission_quorum_missing","no_parsed_match_evidence"]);
export async function recordMatchVerificationCase(db,{leagueId,matchId,verification,reconciliation,inputRevision,ownerDepartment="administration"}){
 if(!db)throw new TypeError("database_required");
 if(!leagueId||!matchId||!verification||!reconciliation||!Number.isSafeInteger(inputRevision)||inputRevision<0)throw new TypeError("verification_results_required");
 const findings=[...(verification.findings??[]),...(reconciliation.findings??[])];
 const publication=await db.prepare("SELECT publication_id,verification_revision,source_submission_id FROM match_publications WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(publication&&findings.some(f=>["review","block"].includes(f.severity)&&!waitingCodes.has(f.code)))
  findings.push({code:"post_publication_review_required",severity:"review",publicationId:publication.publication_id,publishedRevision:publication.verification_revision});

 const status=verificationStatus(findings),now=Math.floor(Date.now()/1000);
 const config=verification.configVersion??null,findingsJson=JSON.stringify(findings),reconciliationJson=JSON.stringify(reconciliation);
 const previous=await db.prepare("SELECT * FROM match_verification_cases WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 const match=await db.prepare("SELECT verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match||Number(match.verification_input_revision)!==inputRevision)throw Error("verification_inputs_changed");
 const project=(row)=>({caseId:row.case_id,matchId,status:row.status,revision:Number(row.revision),inputRevision:Number(row.input_revision),staffInboxItemId:row.staff_inbox_item_id??null,findingsCount:findings.length});
 if(previous&&previous.input_revision===inputRevision&&previous.status===status&&previous.config_version===config&&previous.findings_json===findingsJson&&previous.reconciliation_json===reconciliationJson)return project(previous);
 const caseId=previous?.case_id??crypto.randomUUID(),prior=Number(previous?.revision??0),revision=prior+1;
 const escalate=findings.some(f=>["review","block"].includes(f.severity)&&!waitingCodes.has(f.code));
 const inboxId=previous?.staff_inbox_item_id??(escalate?crypto.randomUUID():null);
 const guard="EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND verification_input_revision=?) AND COALESCE((SELECT revision FROM match_verification_cases WHERE league_id=? AND match_id=?),0)=?";
 const guardArgs=[leagueId,matchId,inputRevision,leagueId,matchId,prior];
 const statements=[];
 if(inboxId&&(escalate||previous?.staff_inbox_item_id)){
  const title="Verification "+status+": "+matchId;
  const summary=(findings.length+" finding(s). "+findings.map(f=>f.code).slice(0,8).join(", ")).slice(0,900);
  statements.push(db.prepare(`INSERT INTO staff_inbox_items(item_id,league_id,category,owner_department,minimum_position,urgency,status,entity_type,entity_id,title,summary,created_at,updated_at)
   SELECT ?,?,'system',?,'member',?,'open','match_verification',?,?,?,?,? WHERE ${guard}
   ON CONFLICT(item_id) DO UPDATE SET title=excluded.title,summary=excluded.summary,urgency=excluded.urgency,updated_at=excluded.updated_at`)
   .bind(inboxId,leagueId,ownerDepartment,status==="blocked"||publication&&escalate?"high":"normal",matchId,title,summary,now,now,...guardArgs));
 }
 statements.push(db.prepare(`INSERT INTO match_verification_cases(case_id,league_id,match_id,status,config_version,findings_json,reconciliation_json,revision,staff_inbox_item_id,created_at,updated_at,input_revision)
  SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard}
  ON CONFLICT(league_id,match_id) DO UPDATE SET status=excluded.status,config_version=excluded.config_version,findings_json=excluded.findings_json,reconciliation_json=excluded.reconciliation_json,revision=excluded.revision,staff_inbox_item_id=excluded.staff_inbox_item_id,updated_at=excluded.updated_at,input_revision=excluded.input_revision`)
  .bind(caseId,leagueId,matchId,status,config,findingsJson,reconciliationJson,revision,inboxId,previous?.created_at??now,now,inputRevision,...guardArgs));
 const caseWriteIndex=statements.length-1;
 if(previous?.staff_inbox_item_id){
  // Check inbox state within the same guarded batch, not from a stale read.
  statements.push(db.prepare("INSERT INTO match_verification_staff_actions(league_id,match_id,case_id,case_revision,input_revision,action,actor_tmid_number,note,recorded_at,before_status,after_status) SELECT ?,?,?,?,?,'evidence_reopened',NULL,?,?,'resolved','open' WHERE changes()=1 AND EXISTS(SELECT 1 FROM staff_inbox_items WHERE league_id=? AND item_id=? AND status='resolved')")
   .bind(leagueId,matchId,caseId,revision,inputRevision,"Verification inputs or findings changed",now,leagueId,inboxId));
  statements.push(db.prepare("UPDATE staff_inbox_items SET status='open',claimed_by_tmid_number=NULL,claimed_at=NULL,waiting_reason=NULL,resolution_note=NULL,resolved_by_tmid_number=NULL,resolved_at=NULL,updated_at=? WHERE league_id=? AND item_id=? AND changes()=1").bind(now,leagueId,inboxId));
 }
 const written=await db.batch(statements);
 if(Number(written[caseWriteIndex]?.meta?.changes??0)!==1)throw Error("verification_inputs_changed");
 return {caseId,matchId,status,revision,inputRevision,staffInboxItemId:inboxId,findingsCount:findings.length};
}
