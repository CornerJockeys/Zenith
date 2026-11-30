import {readActiveScrimReviewSuccessor} from "./scrim-review-successor-read.js";
import {readScrimReconciliation} from "./scrim-reconciliation.js";
import {readDerivedJson,storeDerivedSessionJson} from "./replay-derived-storage.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const fail=x=>{throw Error(x)};
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,"0")).join("");
const state=(db,{leagueId,scrimId})=>db.prepare("SELECT season_id,queue_key,policy,status,closed_at,evidence_revision FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
const reviewRow=(db,{leagueId,scrimId})=>db.prepare("SELECT * FROM scrim_scoring_reviews WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
async function authorize(db,{leagueId,scrimId,actorTmidNumber}){
 if(!key(leagueId)||!key(scrimId))fail("invalid_scrim_identity");
 if(!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
}
export function normalizeScoringReviewSelection(selection){
 if(!Array.isArray(selection)||selection.length<1||selection.length>32)fail("invalid_scrim_round_selection");
 let total=0;
 return selection.map((m,mapIndex)=>{
  if(m?.mapIndex!==mapIndex||!Array.isArray(m.rounds)||m.rounds.length>512)fail("invalid_scrim_round_selection");
  total+=m.rounds.length;if(total>512)fail("invalid_scrim_round_selection");
  let previous=-1;
  const rounds=m.rounds.map(r=>{
   if(!Number.isSafeInteger(r?.roundIndex)||r.roundIndex<=previous||r.roundIndex>=512||!["scoring","non_scoring"].includes(r.kind))fail("invalid_scrim_round_selection");
   previous=r.roundIndex;return {roundIndex:r.roundIndex,kind:r.kind};
  });
  return {mapIndex,rounds};
 });
}
export async function previewScrimScoringReview(db,bucket,args){
 await authorize(db,args);
 const {leagueId,scrimId,actorTmidNumber}=args,selection=normalizeScoringReviewSelection(args.selection);
 const before=await state(db,args);if(!before)fail("scrim_not_found");
 const report=await readScrimReconciliation(db,bucket,{leagueId,scrimId,scoringSelection:selection});
 const after=await state(db,args),existing=await reviewRow(db,args);
 const activeSuccessor=await readActiveScrimReviewSuccessor(db,bucket,args);
 const blockers=[];
 if(!["competitive","casual"].includes(before.policy))blockers.push("scrim_scoring_review_policy_required");
 if(!report.validityPolicy?.rules.enabled||!report.validityPolicy?.scoring||!report.frozenPlan||!report.activation)blockers.push("scrim_scoring_review_context_unconfirmed");
 if(report.scoringPreview?.status!=="candidate_agreement"||!report.scoringPreview.result||!report.coverageComplete||report.findings.some(f=>f.severity==="block")||report.receipts.some(r=>r.integrity!=="verified"))blockers.push("scrim_scoring_review_evidence_unconfirmed");
 if(before.status!=="closed"||!report.activation||before.closed_at<report.activation.startedAt||report.acceptanceBlockers.includes("scrim_evidence_received_before_activation"))blockers.push("scrim_scoring_activation_unconfirmed");
 if(await db.prepare("SELECT 1 AS ok FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? AND tmid_number=?").bind(leagueId,scrimId,actorTmidNumber).first())blockers.push("scrim_independent_reviewer_required");
 if(JSON.stringify(before)!==JSON.stringify(after)||report.evidenceRevision!==before.evidence_revision)blockers.push("scrim_scoring_review_context_changed");
 if(existing)blockers.push("scrim_scoring_review_already_recorded");
 if(await db.prepare("SELECT 1 AS ok FROM scrim_accepted_results WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first())blockers.push("scrim_accepted_result_exists");
 const preview={schema:"zenith.scrim-scoring-review-preview.v1",leagueId,scrimId,seasonId:before.season_id,queueKey:before.queue_key,policy:before.policy,actorTmidNumber,evidenceRevision:before.evidence_revision,plan:report.frozenPlan,activation:report.activation,validity:report.validityPolicy,selection,receipts:report.receipts.map(r=>({receiptId:r.receiptId,tmidNumber:r.tmidNumber,rawSha256:r.rawSha256,parsedSha256:r.parsedSha256,integrity:r.integrity})),candidate:report.scoringPreview?.result??null};
 return {reviewReady:blockers.length===0,blockers,preview,previewHash:await digest(preview),activeSuccessor,review:existing?{status:existing.evidence_revision===after?.evidence_revision?"reviewed_candidate":"stale_evidence",resultSha256:existing.result_sha256,evidenceRevision:existing.evidence_revision}:null,acceptanceReady:false,competitiveCreditAllowed:false,acceptanceBlockers:["scrim_authoritative_source_uncommissioned"]};
}
// Internal integrity reader; callers must independently authorize and fence the projection.
export async function readStoredReview(db,bucket,args,row){
 const value=await readDerivedJson(bucket,{key:row.result_object_key,sha256:row.result_sha256});
 const p=value?.preview,current=await state(db,args);
 const expectedKey=["leagues",args.leagueId,"seasons",p?.seasonId,"scrims",args.scrimId,"published","scoring-review-"+row.evidence_revision,row.result_sha256+".json"].map(encodeURIComponent).join("/");
 if(!p||value.schema!=="zenith.scrim-reviewed-scoring.v1"||p.leagueId!==args.leagueId||p.scrimId!==args.scrimId||p.seasonId!==current?.season_id||p.queueKey!==current?.queue_key||p.policy!==current?.policy||p.evidenceRevision!==row.evidence_revision||p.actorTmidNumber!==row.actor_tmid_number||p.plan?.sha256!==row.plan_sha256||p.validity?.revision!==row.validity_revision||value.reason!==row.reason||value.previewHash!==row.preview_sha256||await digest(p)!==row.preview_sha256||row.result_object_key!==expectedKey||value.scoringVerified!==false||value.competitiveCreditAllowed!==false)fail("scrim_scoring_review_integrity_failure");
 return {status:current.evidence_revision===row.evidence_revision?"reviewed_candidate":"stale_evidence",resultSha256:row.result_sha256,result:value,acceptanceReady:false,competitiveCreditAllowed:false};
}
export async function readScrimScoringReview(db,bucket,args){
 await authorize(db,args);
 const successor=await readActiveScrimReviewSuccessor(db,bucket,args);if(successor?.kind==="scoring")return successor;
 const row=await reviewRow(db,args);
 if(!row)return null;
 return readStoredReview(db,bucket,args,row);
}
export async function recordScrimScoringReview(db,bucket,{leagueId,scrimId,actorTmidNumber,input}){
 const args={leagueId,scrimId,actorTmidNumber};await authorize(db,args);
 if(input?.confirm!==true||input.attestIndependentReview!==true||input.attestNoCredit!==true||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||!sha(input.previewHash)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_scrim_scoring_review_confirmation");
 const selection=normalizeScoringReviewSelection(input.selection),reason=input.reason.trim();
 const exactRetry=async row=>{
  if(row.actor_tmid_number!==actorTmidNumber||row.preview_sha256!==input.previewHash||row.evidence_revision!==input.expectedRevision||row.reason!==reason)fail("scrim_scoring_review_already_recorded");
  const result=await readStoredReview(db,bucket,args,row);
  if(JSON.stringify(result.result.preview.selection)!==JSON.stringify(selection))fail("scrim_scoring_review_already_recorded");
  return result;
 };
 const old=await reviewRow(db,args);if(old)return exactRetry(old);
 const fresh=await previewScrimScoringReview(db,bucket,{...args,selection});
 if(fresh.previewHash!==input.previewHash||fresh.preview.evidenceRevision!==input.expectedRevision)fail("scrim_scoring_review_context_changed");
 if(!fresh.reviewReady)fail("scrim_scoring_review_requirements_unresolved");
 const p=fresh.preview,value={schema:"zenith.scrim-reviewed-scoring.v1",previewHash:fresh.previewHash,preview:p,reason,attestIndependentReview:true,attestNoCredit:true,scoringVerified:false,competitiveCreditAllowed:false};
 const artifact=await storeDerivedSessionJson(bucket,{leagueId,seasonId:p.seasonId,sessionType:"SCRIM",sessionId:scrimId,kind:"published",id:"scoring-review-"+p.evidenceRevision,value});
 await readDerivedJson(bucket,{key:artifact.key,sha256:artifact.sha256});
 try{
 await db.prepare("INSERT INTO scrim_scoring_reviews(league_id,scrim_id,evidence_revision,plan_sha256,validity_revision,preview_sha256,result_object_key,result_sha256,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(leagueId,scrimId,p.evidenceRevision,p.plan.sha256,p.validity.revision,fresh.previewHash,artifact.key,artifact.sha256,actorTmidNumber,reason,Math.floor(Date.now()/1000)).run();
 }catch(e){
 const concurrent=await reviewRow(db,args);if(concurrent)return exactRetry(concurrent);
 if(String(e?.message??"").includes("scrim_scoring_review_context_changed"))fail("scrim_scoring_review_context_changed");throw e;
 }
 return readStoredReview(db,bucket,args,await reviewRow(db,args));
}
// Single live consumer boundary for future rating/eligibility workers.
// No approved source adapter exists yet. A review, legacy accepted row,
// admin input, or environment flag cannot enable production credit.
export async function readScrimEconomyInput(db,{leagueId,scrimId}){
 if(!key(leagueId)||!key(scrimId))fail("invalid_scrim_identity");
 const session=await state(db,{leagueId,scrimId});if(!session)fail("scrim_not_found");
 const held=await db.prepare("SELECT 1 AS held FROM current_competition_correction_holds WHERE league_id=? AND target_kind='scrim' AND target_id=?").bind(leagueId,scrimId).first();
 return {schema:"zenith.scrim-economy-input.v1",leagueId,scrimId,seasonId:session.season_id,queueKey:session.queue_key,policy:session.policy,status:"blocked",blockers:["scrim_authoritative_source_uncommissioned",...(held?["competition_correction_held"]:[])],result:null,ratingAllowed:false,eligibilityPointsAllowed:false};
}
