import {readScrimEconomyInput} from "./scrim-scoring-review.js";
import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
import {readBoundScrimValidity} from "./scrim-validity-policy.js";
import {readScrimActivation} from "./scrim-plan-activation.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const application=(db,{leagueId,scrimId})=>db.prepare("SELECT * FROM scrim_point_applications WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
// Candidate full-field award contract. It is not evidence of acceptance.
// The eventual source must attest complete qualifying participation.
export async function prepareScrimPointApplication(db,input,{now=clock()}={}){
 const r=input?.result;
 if(input?.schema!=="zenith.scrim-economy-input.v1"||input.status!=="accepted"||input.eligibilityPointsAllowed!==true||!["competitive","casual"].includes(input.policy)||!sha(input.resultSha256)||
 r?.schema!=="zenith.scrim-accepted-participation.v1"||r.leagueId!==input.leagueId||r.scrimId!==input.scrimId||r.seasonId!==input.seasonId||r.queueKey!==input.queueKey||r.policy!==input.policy||
 ![r.leagueId,r.scrimId,r.seasonId,r.queueKey].every(key)||!sha(r.planSha256)||!int(r.evidenceRevision,0)||!int(r.validityRevision,1)||!int(r.startedAt,1)||!int(r.closedAt,r.startedAt)||!int(now,r.closedAt))fail("scrim_point_authoritative_participation_required");
 const scope={leagueId:r.leagueId,scrimId:r.scrimId};
 const [s,a,f,v,activation]=await Promise.all([
 db.prepare("SELECT * FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(r.leagueId,r.scrimId).first(),
 db.prepare("SELECT * FROM scrim_accepted_results WHERE league_id=? AND scrim_id=?").bind(r.leagueId,r.scrimId).first(),
 readFrozenScrimPlan(db,scope),readBoundScrimValidity(db,scope),readScrimActivation(db,scope)]);
 if(!s||s.status!=="closed"||s.season_id!==r.seasonId||s.queue_key!==r.queueKey||s.policy!==r.policy||s.evidence_revision!==r.evidenceRevision||s.closed_at!==r.closedAt||
 !a||a.result_sha256!==input.resultSha256||a.verified_at<r.closedAt||a.verified_at>now||
 f?.sha256!==r.planSha256||v?.planSha256!==r.planSha256||v.revision!==r.validityRevision||!v.rules.enabled||!v.scoring||activation?.planSha256!==r.planSha256||activation.startedAt!==r.startedAt)fail("scrim_point_context_changed");
 const expected=f.plan.participants.map(p=>p.tmidNumber).sort((a,b)=>a-b);
 if(!Array.isArray(r.qualifyingParticipantTmids)||r.qualifyingParticipantTmids.some(n=>!int(n,1))||
 JSON.stringify([...r.qualifyingParticipantTmids].sort((a,b)=>a-b))!==JSON.stringify(expected)||expected.length!==2*v.rules.teamSize)fail("scrim_point_authoritative_participation_required");
 const points=v.rules.eligibilityPoints;
 return {leagueId:r.leagueId,scrimId:r.scrimId,seasonId:r.seasonId,queueKey:r.queueKey,policy:r.policy,resultSha256:input.resultSha256,planSha256:r.planSha256,evidenceRevision:r.evidenceRevision,validityRevision:r.validityRevision,startedAt:r.startedAt,closedAt:r.closedAt,appliedAt:now,points,participantCount:expected.length,participantTmids:expected};
}
const result=row=>({status:"applied",leagueId:row.league_id,scrimId:row.scrim_id,seasonId:row.season_id,queueKey:row.queue_key,policy:row.policy,resultSha256:row.result_sha256,evidenceRevision:row.evidence_revision,validityRevision:row.validity_revision,closedAt:row.closed_at,appliedAt:row.applied_at,points:row.points,participantCount:row.participant_count});
// Fixed authority boundary plus a separate SQL commissioning lock; no public write.
export async function applyScrimPoints(db,{leagueId,scrimId}){
 if(!key(leagueId)||!key(scrimId))fail("invalid_scrim_point_scope");
 const scope={leagueId,scrimId},input=await readScrimEconomyInput(db,scope);
 if(input.status!=="accepted"||input.eligibilityPointsAllowed!==true)return {status:"blocked",blockers:input.blockers??["scrim_point_authoritative_participation_required"]};
 const p=await prepareScrimPointApplication(db,input);
 const compare=row=>{
  if(row.result_sha256!==p.resultSha256||row.evidence_revision!==p.evidenceRevision||row.validity_revision!==p.validityRevision||row.points!==p.points)fail("scrim_point_source_conflict");
  return result(row);
 };
 const old=await application(db,scope);if(old)return compare(old);
 if(p.points===0)return {status:"no_credit",leagueId,scrimId,points:0};
 try{
  await db.prepare("INSERT INTO scrim_point_applications(league_id,scrim_id,season_id,queue_key,policy,result_sha256,plan_sha256,evidence_revision,validity_revision,started_at,closed_at,applied_at,points,participant_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.leagueId,p.scrimId,p.seasonId,p.queueKey,p.policy,p.resultSha256,p.planSha256,p.evidenceRevision,p.validityRevision,p.startedAt,p.closedAt,p.appliedAt,p.points,p.participantCount).run();
 }catch(e){const concurrent=await application(db,scope);if(concurrent)return compare(concurrent);throw e;}
 return compare(await application(db,scope));
}
// Historical award facts only, not an eligibility balance. Late evidence
// marks a credit stale without deleting it or silently treating it as valid.
export async function readScrimPointHistory(db,{leagueId,seasonId,tmidNumber,asOf=clock(),beforeClosedAt=null,beforeScrimId=null,limit=50}){
 if(!key(leagueId)||!key(seasonId)||!int(tmidNumber,1)||!int(asOf,1)||!int(limit,1,100)||
 (beforeClosedAt===null)!==(beforeScrimId===null)||beforeClosedAt!==null&&(!int(beforeClosedAt,1)||!key(beforeScrimId)))fail("invalid_scrim_point_scope");
 const rows=(await db.prepare("SELECT a.*,CASE WHEN s.status='closed' AND s.evidence_revision=a.evidence_revision AND s.closed_at=a.closed_at AND r.result_sha256=a.result_sha256 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=a.league_id AND h.target_kind='scrim' AND h.target_id=a.scrim_id) THEN 1 ELSE 0 END AS current_source FROM scrim_point_ledger l JOIN scrim_point_applications a ON a.league_id=l.league_id AND a.scrim_id=l.scrim_id LEFT JOIN scrim_intake_sessions s ON s.league_id=a.league_id AND s.scrim_id=a.scrim_id LEFT JOIN scrim_accepted_results r ON r.league_id=a.league_id AND r.scrim_id=a.scrim_id WHERE l.league_id=? AND a.season_id=? AND l.tmid_number=? AND a.closed_at<=? AND a.applied_at<=?"+(beforeClosedAt===null?"":" AND (a.closed_at<? OR (a.closed_at=? AND a.scrim_id<?))")+" ORDER BY a.closed_at DESC,a.scrim_id DESC LIMIT ?").bind(leagueId,seasonId,tmidNumber,asOf,asOf,...(beforeClosedAt===null?[]:[beforeClosedAt,beforeClosedAt,beforeScrimId]),limit+1).all()).results??[];
 const entries=rows.slice(0,limit).map(r=>({...result(r),sourceStatus:r.current_source===1?"current":"stale"}));
 const last=entries.at(-1);
 return {schema:"zenith.scrim-point-history.v1",leagueId,seasonId,tmidNumber,asOf,entries,next:rows.length>limit?{beforeClosedAt:last.closedAt,beforeScrimId:last.scrimId}:null,eligibilityCalculated:false};
}
