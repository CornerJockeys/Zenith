// Durable independent review of corroborated FFA observations. No accepted result or rating write.
import {readScrimReconciliation} from './scrim-reconciliation.js';
import {readDerivedJson,storeDerivedSessionJson} from './replay-derived-storage.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const sha=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min;
const fail=x=>{throw Error(x)};
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,'0')).join('');
const state=(db,a)=>db.prepare('SELECT season_id,queue_key,policy,status,closed_at,evidence_revision FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?').bind(a.leagueId,a.scrimId).first();
const held=(db,a)=>db.prepare("SELECT 1 AS held FROM current_competition_correction_holds WHERE league_id=? AND target_kind='scrim' AND target_id=?").bind(a.leagueId,a.scrimId).first();
const participant=(db,a)=>db.prepare('SELECT 1 AS ok FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? AND tmid_number=?').bind(a.leagueId,a.scrimId,a.actorTmidNumber).first();
const row=(db,a,revision=null)=>db.prepare('SELECT * FROM scrim_ffa_observation_reviews WHERE league_id=? AND scrim_id=?'+(revision===null?'':' AND evidence_revision=?')+' ORDER BY evidence_revision DESC LIMIT 1').bind(a.leagueId,a.scrimId,...(revision===null?[]:[revision])).first();
async function authorize(db,a){
 if(!key(a.leagueId)||!key(a.scrimId))fail('invalid_scrim_identity');
 if(!int(a.actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail('league_admin_required');
}
// Deterministic projection from a reconciliation report, not a public input endpoint.
export function buildFfaObservationReviewPreview(report,a){
 const blockers=[],comparison=report?.recorderComparison;
 if(report?.policy!=='development'||report.sessionStatus!=='closed'||report.frozenPlan?.sidePolicyVersion!=='ffa-slot-order-v1'||report.validityPolicy?.scoring?.method!=='ffa_map_placement_v1'||report.validityPolicy?.rules?.teamSize!==1||report.validityPolicy?.rules?.ratingAllowed!==false||report.validityPolicy?.rules?.eligibilityPoints!==0||report.validityPolicy?.rules?.enabled!==true)blockers.push('scrim_ffa_review_scope_unconfirmed');
 if(!report?.coverageComplete||!report.activation||report.activation.planSha256!==report.frozenPlan?.sha256||comparison?.status!=='observational_agreement'||comparison.findings?.length!==0||comparison.candidate?.schema!=='zenith.scrim-ffa-scoring-candidate.v1'||comparison.candidate?.status!=='calculated'||comparison.candidate?.findings?.length!==0||comparison.scoringVerified!==false||comparison.competitiveCreditAllowed!==false)blockers.push('scrim_ffa_review_evidence_unconfirmed');
 const receipts=(report?.receipts??[]).map(r=>({receiptId:r.receiptId,tmidNumber:r.tmidNumber,rawSha256:r.rawSha256,parsedSha256:r.parsedSha256}));
 if(!Array.isArray(report?.receipts)||receipts.length<2||receipts.length>8||new Set(receipts.map(r=>r.receiptId)).size!==receipts.length||new Set(receipts.map(r=>r.tmidNumber)).size<2||new Set(receipts.map(r=>r.rawSha256)).size<2||
 report.receipts.some(r=>r.integrity!=='verified'||r.comparison!=='observation_only'||!key(r.receiptId)||!int(r.tmidNumber,1)||!sha(r.rawSha256)||!sha(r.parsedSha256)))blockers.push('scrim_ffa_review_receipts_unconfirmed');
 const members=new Set((report?.frozenPlan?.participants??[]).map(p=>p.tmidNumber)),order=comparison?.candidate?.finishOrder;
 if(members.size!==4||!Array.isArray(order)||order.length!==4||new Set(order.map(p=>p.tmidNumber)).size!==4||new Set(order.map(p=>p.position)).size!==4||order.some(p=>!members.has(p.tmidNumber)||!int(p.position,1)||p.position>4)||receipts.some(r=>!members.has(r.tmidNumber)))blockers.push('scrim_ffa_review_field_unconfirmed');
 // The legacy diagnostic raises this particular block when observation-only
 // receipts are deliberately excluded; the separate comparator is decisive.
 if(report?.findings?.some(f=>f.severity==='block'&&f.code!=='scrim_distinct_submitters_missing'))blockers.push('scrim_ffa_review_reconciliation_blocked');
 if(members.has(a.actorTmidNumber))blockers.push('scrim_independent_reviewer_required');
 const authorityBlockers=['scrim_authoritative_source_uncommissioned','recorder_observations_not_authoritative','recorder_independence_not_verified'];
 if(!report?.expectedRoom?.serverLogin||report.findings?.some(f=>/room|server_login/.test(f.code)&&f.code!=='room_provider_authority_uncommissioned'))authorityBlockers.push('scrim_room_identity_unconfirmed');
 if(report?.expectedRoom?.authority==='reported_only')authorityBlockers.push('room_provider_authority_uncommissioned');
 const preview={schema:'zenith.scrim-ffa-observation-review-preview.v1',leagueId:a.leagueId,scrimId:a.scrimId,seasonId:report?.seasonId,queueKey:report?.queueKey,evidenceRevision:report?.evidenceRevision,actorTmidNumber:a.actorTmidNumber,
 plan:report?.frozenPlan??null,validity:report?.validityPolicy??null,activation:report?.activation??null,expectedRoom:report?.expectedRoom??null,receipts,candidate:comparison?.candidate??null,observationFindings:report?.findings??[],authorityBlockers};
 return {reviewReady:blockers.length===0,blockers,preview,acceptanceReady:false,competitiveCreditAllowed:false};
}
export async function previewFfaObservationReview(db,bucket,a){
 await authorize(db,a);
 const before=await state(db,a);if(!before)fail('scrim_not_found');
 const report=await readScrimReconciliation(db,bucket,a);
 const p=buildFfaObservationReviewPreview(report,a);
 if(JSON.stringify(before)!==JSON.stringify(await state(db,a))||report.evidenceRevision!==before.evidence_revision)p.blockers.push('scrim_ffa_review_context_changed');
 if(await held(db,a))p.blockers.push('competition_correction_held');
 if(await participant(db,a)&&!p.blockers.includes('scrim_independent_reviewer_required'))p.blockers.push('scrim_independent_reviewer_required');
 if(await row(db,a,before.evidence_revision))p.blockers.push('scrim_ffa_review_already_recorded');
 p.reviewReady=p.blockers.length===0;
 return {...p,previewHash:await digest(p.preview)};
}
// Recheck all reviewed facts using the original reviewer, not the current
// staff reader. A matching revision alone is not proof that room assignments,
// parser output or object availability are unchanged.
export async function checkFfaObservationReviewCurrency(report,storedPreview,previewHash){
 const fresh=buildFfaObservationReviewPreview(report,{leagueId:storedPreview.leagueId,scrimId:storedPreview.scrimId,actorTmidNumber:storedPreview.actorTmidNumber});
 if(!fresh.reviewReady||await digest(fresh.preview)!==previewHash)return 'stale_context';
 return 'reviewed_observation';
}
async function readStored(db,bucket,a,r){
 const value=await readDerivedJson(bucket,{key:r.result_object_key,sha256:r.result_sha256}),p=value?.preview,current=await state(db,a);
 const expected=['leagues',a.leagueId,'seasons',p?.seasonId,'scrims',a.scrimId,'published','ffa-observation-review-'+r.evidence_revision,r.result_sha256+'.json'].map(encodeURIComponent).join('/');
 if(value?.schema!=='zenith.scrim-ffa-reviewed-observation.v1'||!p||p.leagueId!==a.leagueId||p.scrimId!==a.scrimId||p.seasonId!==current?.season_id||p.queueKey!==current?.queue_key||p.evidenceRevision!==r.evidence_revision||p.actorTmidNumber!==r.actor_tmid_number||p.plan?.sha256!==r.plan_sha256||p.validity?.revision!==r.validity_revision||value.previewHash!==r.preview_sha256||await digest(p)!==r.preview_sha256||JSON.stringify(p.receipts)!==r.receipts_json||value.reason!==r.reason||value.attestIndependentReview!==true||value.attestNoCredit!==true||value.competitiveCreditAllowed!==false||value.acceptanceReady!==false||value.scoringVerified!==false||r.result_object_key!==expected)fail('scrim_ffa_review_integrity_failure');
 let status=await held(db,a)?'held':current.status!=='closed'||current.evidence_revision!==r.evidence_revision?'stale_evidence':null;
 if(!status){
  const report=await readScrimReconciliation(db,bucket,a);
  status=await checkFfaObservationReviewCurrency(report,p,r.preview_sha256);
  const after=await state(db,a);
  if(await held(db,a))status='held';
  else if(!after||JSON.stringify(current)!==JSON.stringify(after))status='stale_evidence';
 }
 return {status,evidenceRevision:r.evidence_revision,resultSha256:r.result_sha256,recordedAt:r.recorded_at,result:value,acceptanceReady:false,competitiveCreditAllowed:false};
}
export async function readFfaObservationReview(db,bucket,a){
 await authorize(db,a);const r=await row(db,a);return r?readStored(db,bucket,a,r):null;
}
export async function recordFfaObservationReview(db,bucket,a,{now=Math.floor(Date.now()/1000)}={}){
 await authorize(db,a);const input=a.input;
 if(input?.confirm!==true||input.attestIndependentReview!==true||input.attestNoCredit!==true||!int(input.expectedRevision)||!sha(input.previewHash)||typeof input.reason!=='string'||!input.reason.trim()||input.reason.trim().length>500||!int(now,1))fail('invalid_scrim_ffa_review_confirmation');
 const reason=input.reason.trim();
 const exact=async r=>{
  if(r.actor_tmid_number!==a.actorTmidNumber||r.preview_sha256!==input.previewHash||r.reason!==reason)fail('scrim_ffa_review_already_recorded');
  return readStored(db,bucket,a,r);
 };
 const old=await row(db,a,input.expectedRevision);if(old)return exact(old);
 const p=await previewFfaObservationReview(db,bucket,a);
 if(!p.reviewReady||p.previewHash!==input.previewHash||p.preview.evidenceRevision!==input.expectedRevision)fail('scrim_ffa_review_context_changed');
 const value={schema:'zenith.scrim-ffa-reviewed-observation.v1',preview:p.preview,previewHash:p.previewHash,reason,attestIndependentReview:true,attestNoCredit:true,scoringVerified:false,acceptanceReady:false,competitiveCreditAllowed:false};
 const artifact=await storeDerivedSessionJson(bucket,{leagueId:a.leagueId,seasonId:p.preview.seasonId,sessionType:'SCRIM',sessionId:a.scrimId,kind:'published',id:'ffa-observation-review-'+input.expectedRevision,value});
 await readDerivedJson(bucket,{key:artifact.key,sha256:artifact.sha256});
 try{
  await db.prepare('INSERT INTO scrim_ffa_observation_reviews(league_id,scrim_id,evidence_revision,plan_sha256,validity_revision,preview_sha256,result_object_key,result_sha256,receipts_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(a.leagueId,a.scrimId,input.expectedRevision,p.preview.plan.sha256,p.preview.validity.revision,p.previewHash,artifact.key,artifact.sha256,JSON.stringify(p.preview.receipts),a.actorTmidNumber,reason,now).run();
 }catch(e){const concurrent=await row(db,a,input.expectedRevision);if(concurrent)return exact(concurrent);throw e;}
 return exact(await row(db,a,input.expectedRevision));
}
