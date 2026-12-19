import {readActiveScrimReviewSuccessor} from "./scrim-review-successor-read.js";
import {readScrimReconciliation} from "./scrim-reconciliation.js";
import {readDerivedJson,storeDerivedSessionJson} from "./replay-derived-storage.js";
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,"0")).join("");
const fail=x=>{throw Error(x)};
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
async function authorize(db,{leagueId,scrimId,actorTmidNumber}){
 if(!key(leagueId)||!key(scrimId))fail("invalid_scrim_identity");
 if(!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
}
const session=(db,{leagueId,scrimId})=>db.prepare("SELECT season_id,policy,status,closed_at,evidence_revision FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
const stored=(db,{leagueId,scrimId})=>db.prepare("SELECT * FROM scrim_development_reviews WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
export async function previewScrimDevelopmentReview(db,bucket,args){
 await authorize(db,args);
 const {leagueId,scrimId,actorTmidNumber}=args;
 const before=await session(db,args);if(!before)fail("scrim_not_found");
 const report=await readScrimReconciliation(db,bucket,{leagueId,scrimId});
 const after=await session(db,args);
 const old=await stored(db,args);
 const activeSuccessor=await readActiveScrimReviewSuccessor(db,bucket,args);
 const blockers=[];
 if(before.policy!=="development")blockers.push("scrim_development_policy_required");
 if(await db.prepare("SELECT 1 AS ok FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? AND tmid_number=?").bind(leagueId,scrimId,actorTmidNumber).first())blockers.push("scrim_independent_reviewer_required");
 if(before.status!=="closed"||!report.activation||!report.frozenPlan||before.closed_at<report.activation.startedAt)blockers.push("scrim_closed_activation_required");
 if(report.status!=="candidate_agreement"||!report.coverageComplete||report.receipts.some(r=>r.integrity!=="verified"||r.planComparison!=="matches_static_plan"))blockers.push("scrim_clean_evidence_required");
 if(report.acceptanceBlockers.includes("scrim_evidence_received_before_activation"))blockers.push("scrim_evidence_received_before_activation");
 if(before.evidence_revision!==after?.evidence_revision||report.evidenceRevision!==before.evidence_revision)blockers.push("scrim_review_context_changed");
 if(old)blockers.push("scrim_review_already_recorded");
 const sourceReceiptId=report.comparableGroups.length===1?report.comparableGroups[0][0]:null;
 if(!sourceReceiptId)blockers.push("scrim_review_source_required");
 const preview={schema:"zenith.scrim-development-preview.v1",leagueId,scrimId,seasonId:before.season_id,actorTmidNumber,evidenceRevision:before.evidence_revision,sourceReceiptId,planSha256:report.frozenPlan?.sha256??null,activation:report.activation,receipts:report.receipts};
 return {ready:blockers.length===0,blockers,preview,previewHash:await digest(preview),activeSuccessor,review:old?{evidenceRevision:old.evidence_revision,actorTmidNumber:old.actor_tmid_number,reason:old.reason,recordedAt:old.recorded_at,resultSha256:old.result_sha256,status:old.evidence_revision===after?.evidence_revision?"reviewed":"stale_evidence"}:null,report,competitiveCreditAllowed:false};
}
export async function acceptScrimDevelopmentReview(db,bucket,{leagueId,scrimId,actorTmidNumber,input}){
 const args={leagueId,scrimId,actorTmidNumber};await authorize(db,args);
 if(input?.confirm!==true||input.attestIndependentEvidence!==true||input.attestDevelopmentOnly!==true||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||!sha(input.previewHash)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_scrim_review_confirmation");
 const existing=await stored(db,args);
 if(existing){
  if(existing.actor_tmid_number!==actorTmidNumber||existing.preview_sha256!==input.previewHash||existing.evidence_revision!==input.expectedRevision||existing.reason!==input.reason.trim())fail("scrim_review_already_recorded");
  const value=await readDerivedJson(bucket,{key:existing.result_object_key,sha256:existing.result_sha256});
  const current=await session(db,args);
  return {status:current?.evidence_revision===existing.evidence_revision?"reviewed":"stale_evidence",resultSha256:existing.result_sha256,result:value,competitiveCreditAllowed:false};
 }
 const fresh=await previewScrimDevelopmentReview(db,bucket,args);
 if(fresh.preview.evidenceRevision!==input.expectedRevision||fresh.previewHash!==input.previewHash)fail("scrim_review_context_changed");
 if(!fresh.ready)fail("scrim_review_requirements_unresolved");
 const p=fresh.preview;
 const source=await db.prepare("SELECT parsed_object_key,parsed_sha256 FROM scrim_recording_receipts WHERE league_id=? AND scrim_id=? AND receipt_id=? AND status='parsed'").bind(leagueId,scrimId,p.sourceReceiptId).first();
 if(!source||source.parsed_sha256!==p.receipts.find(r=>r.receiptId===p.sourceReceiptId)?.parsedSha256)fail("scrim_review_context_changed");
 const parsed=await readDerivedJson(bucket,{key:source.parsed_object_key,sha256:source.parsed_sha256});
 // These are reported scores and round counts, not a validated winner or
 // credit. The immutable selected parsed object retains all round detail.
 const result={schema:"zenith.scrim-development-result.v1",leagueId,scrimId,seasonId:p.seasonId,policy:"development",competitiveCreditAllowed:false,scoringPolicy:null,previewHash:fresh.previewHash,evidenceRevision:p.evidenceRevision,planSha256:p.planSha256,activation:p.activation,sourceReceiptId:p.sourceReceiptId,sourceParsedSha256:source.parsed_sha256,sourceParsedObjectKey:source.parsed_object_key,receipts:p.receipts,participants:fresh.report.frozenPlan.participants,maps:parsed.maps.map(m=>({mapIndex:m.mapIndex,uid:m.uid,reportedTeamScores:m.finalTeamScores,reportedPodium:m.finalPodium,scoringRoundCount:m.scoringRoundCount})),review:{actorTmidNumber,reason:input.reason.trim(),attestIndependentEvidence:true,attestDevelopmentOnly:true}};
 const artifact=await storeDerivedSessionJson(bucket,{leagueId,seasonId:p.seasonId,sessionType:"SCRIM",sessionId:scrimId,kind:"published",id:"development-review-"+p.evidenceRevision,value:result});
 await readDerivedJson(bucket,{key:artifact.key,sha256:artifact.sha256});
 try{
  await db.prepare("INSERT INTO scrim_development_reviews(league_id,scrim_id,evidence_revision,plan_sha256,preview_sha256,source_receipt_id,result_object_key,result_sha256,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(leagueId,scrimId,p.evidenceRevision,p.planSha256,fresh.previewHash,p.sourceReceiptId,artifact.key,artifact.sha256,actorTmidNumber,input.reason.trim(),Math.floor(Date.now()/1000)).run();
 }catch(e){
  if(String(e?.message??"").includes("scrim_review_context_changed"))fail("scrim_review_context_changed");
  if(await stored(db,args))fail("scrim_review_already_recorded");
  throw e;
 }
 return {status:"reviewed",resultSha256:artifact.sha256,result,competitiveCreditAllowed:false};
}
