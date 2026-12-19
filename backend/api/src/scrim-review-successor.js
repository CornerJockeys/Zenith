import {readCorrectionReview} from "./competition-corrections.js";
import {previewScrimDevelopmentReview} from "./scrim-development-review.js";
import {previewScrimScoringReview} from "./scrim-scoring-review.js";
import {readActiveScrimReviewSuccessor} from "./scrim-review-successor-read.js";
import {readDerivedJson,storeDerivedSessionJson} from "./replay-derived-storage.js";
const fail=x=>{throw Error(x)};
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,"0")).join("");
const scope=a=>({leagueId:a.leagueId,targetKind:"scrim",targetId:a.scrimId,actorTmidNumber:a.actorTmidNumber});
export async function readScrimReviewSuccessors(db,bucket,a){
 const correction=await readCorrectionReview(db,scope(a));
 const active=await readActiveScrimReviewSuccessor(db,bucket,a);
 const history=(await db.prepare("SELECT revision,review_kind,previous_sha256,result_sha256,evidence_revision,hold_revision,actor_tmid_number,reason,recorded_at FROM scrim_review_successors WHERE league_id=? AND scrim_id=? ORDER BY revision DESC LIMIT 101").bind(a.leagueId,a.scrimId).all()).results??[];
 return {correction,active,history:history.slice(0,100),historyTruncated:history.length>100,competitiveCreditAllowed:false};
}
export async function previewScrimReviewSuccessor(db,bucket,a){
 const before=await readCorrectionReview(db,scope(a)),ctx=JSON.parse(before.sourceContext);
 if(!before.scrimReviewReplacementAvailable||ctx[2]!==null||!sha(ctx[3]))fail("scrim_successor_hold_required");
 const s=await db.prepare("SELECT policy FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(a.leagueId,a.scrimId).first();
 const kind=s?.policy==="development"?"development":"scoring";
 if(kind==="development"&&a.selection!=null)fail("invalid_scrim_round_selection");
 const candidate=kind==="development"?await previewScrimDevelopmentReview(db,bucket,a):await previewScrimScoringReview(db,bucket,a);
 // Only the one-original constraint is superseded. All evidence, independence,
 // activation, scoring, integrity and source commissioning guards remain.
 const originalBlocker=kind==="development"?"scrim_review_already_recorded":"scrim_scoring_review_already_recorded";
 const blockers=candidate.blockers.filter(b=>b!==originalBlocker);
 if(!candidate.blockers.includes(originalBlocker))blockers.push("scrim_successor_original_required");
 const after=await readCorrectionReview(db,scope(a));
 if(before.generation!==after.generation||before.revision!==after.revision||before.sourceContext!==after.sourceContext||candidate.preview.evidenceRevision!==ctx[0])fail("scrim_successor_context_changed");
 const p=candidate.preview,preview={schema:"zenith.scrim-review-successor-preview.v1",leagueId:a.leagueId,scrimId:a.scrimId,seasonId:before.seasonId,actorTmidNumber:a.actorTmidNumber,kind,revision:(before.activeScrimReview?.revision??0)+1,previousSha256:ctx[3],holdRevision:before.revision,generation:before.generation,sourceContext:before.sourceContext,evidenceRevision:p.evidenceRevision,planSha256:kind==="development"?p.planSha256:p.plan?.sha256??null,validityRevision:kind==="development"?null:p.validity?.revision??null,candidate:p,candidatePreviewHash:candidate.previewHash};
 return {ready:blockers.length===0,blockers,preview,previewHash:await digest(preview),acceptanceReady:false,competitiveCreditAllowed:false};
}
export async function publishScrimReviewSuccessor(db,bucket,a){
 await readCorrectionReview(db,scope(a));
 const i=a.input;
 if(i?.confirm!==true||i.attestIndependentReview!==true||i.attestNoCredit!==true||!sha(i.previewHash)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_scrim_successor_confirmation");
 const reason=i.reason.trim(),lookup=()=>db.prepare("SELECT * FROM scrim_review_successors WHERE league_id=? AND scrim_id=? AND actor_tmid_number=? AND preview_sha256=?").bind(a.leagueId,a.scrimId,a.actorTmidNumber,i.previewHash).first();
 const exact=r=>{if(!r||r.reason!==reason)fail("scrim_successor_context_changed");return {revision:r.revision,resultSha256:r.result_sha256,competitiveCreditAllowed:false,acceptanceReady:false};};
 const existing=await lookup();if(existing)return exact(existing);
 const fresh=await previewScrimReviewSuccessor(db,bucket,{...a,selection:i.selection});
 if(fresh.previewHash!==i.previewHash)fail("scrim_successor_context_changed");
 if(!fresh.ready)fail("scrim_successor_requirements_unresolved");
 const p=fresh.preview,value={schema:"zenith.scrim-review-successor.v1",preview:p,previewHash:fresh.previewHash,reason,attestIndependentReview:true,attestNoCredit:true,acceptanceReady:false,competitiveCreditAllowed:false};
 const stored=await storeDerivedSessionJson(bucket,{leagueId:p.leagueId,seasonId:p.seasonId,sessionType:"SCRIM",sessionId:p.scrimId,kind:"published",id:"review-successor-"+p.revision,value});
 await readDerivedJson(bucket,{key:stored.key,sha256:stored.sha256});
 try{
 await db.prepare("INSERT INTO scrim_review_successors(league_id,scrim_id,revision,review_kind,previous_sha256,hold_revision,expected_generation,source_context,evidence_revision,plan_sha256,validity_revision,preview_sha256,result_object_key,result_sha256,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.leagueId,p.scrimId,p.revision,p.kind,p.previousSha256,p.holdRevision,p.generation,p.sourceContext,p.evidenceRevision,p.planSha256,p.validityRevision,fresh.previewHash,stored.key,stored.sha256,p.actorTmidNumber,reason,Math.floor(Date.now()/1000)).run();
 }catch(e){const concurrent=await lookup();if(concurrent)return exact(concurrent);if(/scrim_successor_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("scrim_successor_context_changed");throw e;}
 return exact(await lookup());
}
