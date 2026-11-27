import {simulateEloRounds} from "./scrim-elo.js";
import {readEloPolicy,readEloPlayerState} from "./scrim-elo-ledger.js";
import {readScrimEconomyInput} from "./scrim-scoring-review.js";
import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
import {readBoundScrimValidity} from "./scrim-validity-policy.js";
import {readScrimActivation} from "./scrim-plan-activation.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const application=(db,{leagueId,scrimId})=>db.prepare("SELECT * FROM scrim_elo_applications WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
const session=(db,{leagueId,scrimId})=>db.prepare("SELECT season_id,queue_key,policy,status,created_at,closed_at,evidence_revision FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
const accepted=(db,{leagueId,scrimId})=>db.prepare("SELECT result_sha256,verified_at,rating_applied_at FROM scrim_accepted_results WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
// Read-only planner for the future authoritative placement contract. Its
// input is NOT proof of authority and it cannot write any ledger entries.
export async function prepareScrimEloApplication(db,input,{now=clock()}={}){
 const r=input?.result;
 if(input?.schema!=="zenith.scrim-economy-input.v1"||input.status!=="accepted"||input.ratingAllowed!==true||input.policy!=="competitive"||!sha(input.resultSha256)||
 r?.schema!=="zenith.scrim-accepted-placement.v1"||r.leagueId!==input.leagueId||r.scrimId!==input.scrimId||r.seasonId!==input.seasonId||r.queueKey!==input.queueKey||r.policy!==input.policy||
 ![r.leagueId,r.scrimId,r.seasonId,r.queueKey].every(key)||!sha(r.planSha256)||!int(r.evidenceRevision,0)||!int(r.validityRevision,1)||!int(r.startedAt,1)||!int(r.closedAt,r.startedAt)||!int(now,r.closedAt))fail("elo_authoritative_placement_required");
 const scope={leagueId:r.leagueId,scrimId:r.scrimId},ratingScope={leagueId:r.leagueId,seasonId:r.seasonId};
 const [s,a,frozen,validity,activation]=await Promise.all([session(db,scope),accepted(db,scope),readFrozenScrimPlan(db,scope),readBoundScrimValidity(db,scope),readScrimActivation(db,scope)]);
 if(!s||s.status!=="closed"||s.policy!=="competitive"||s.season_id!==r.seasonId||s.queue_key!==r.queueKey||s.evidence_revision!==r.evidenceRevision||s.closed_at!==r.closedAt||!a||a.result_sha256!==input.resultSha256||a.rating_applied_at!==null||a.verified_at<r.closedAt||a.verified_at>now||
 frozen?.sha256!==r.planSha256||validity?.planSha256!==r.planSha256||validity.revision!==r.validityRevision||!validity.rules.enabled||!validity.rules.ratingAllowed||!validity.scoring||activation?.planSha256!==r.planSha256||activation.startedAt!==r.startedAt)fail("elo_application_context_changed");
 const policy=await readEloPolicy(db,ratingScope,s.created_at);if(!policy)fail("elo_policy_required");
 const participants=frozen.plan.participants,sides=new Map(participants.map(p=>[p.tmidNumber,p.side]));
 if(!Array.isArray(r.rounds)||r.rounds.length<1||r.rounds.length>512)fail("elo_authoritative_placement_required");
 const mapCounts=Array(frozen.plan.maps.length).fill(0);
 for(const round of r.rounds){
  if(!int(round?.mapIndex,0,mapCounts.length-1)||!Array.isArray(round.finishOrder)||round.finishOrder.length!==participants.length||round.finishOrder.some(p=>!p||!sides.has(p.tmidNumber)||sides.get(p.tmidNumber)!==p.side))fail("elo_authoritative_placement_required");
  mapCounts[round.mapIndex]++;
 }
 if(mapCounts.some(n=>n<validity.rules.minScoringRoundsPerMap))fail("elo_authoritative_placement_required");
 const prior=await Promise.all(participants.map(async p=>{
  const state=await readEloPlayerState(db,{...ratingScope,tmidNumber:p.tmidNumber},{asOf:now});
  if(state.status!=="initialized"||!state.entry||state.entry.effectiveAt>=r.startedAt)fail("elo_application_prior_state_changed");
  return {tmidNumber:p.tmidNumber,sequence:state.entry.sequence,rating:state.entry.rating,roundsPlayed:state.entry.roundsPlayed};
 }));
 const calculation=simulateEloRounds(policy.policy,prior,r.rounds),byId=new Map(prior.map(p=>[p.tmidNumber,p]));
 const updates=calculation.final.map(p=>{const old=byId.get(p.tmidNumber);return {tmidNumber:p.tmidNumber,priorSequence:old.sequence,priorRating:old.rating,priorRoundsPlayed:old.roundsPlayed,rating:p.rating,roundsPlayed:p.roundsPlayed,provisional:p.provisional};});
 return {leagueId:r.leagueId,scrimId:r.scrimId,seasonId:r.seasonId,resultSha256:input.resultSha256,planSha256:r.planSha256,evidenceRevision:r.evidenceRevision,validityRevision:r.validityRevision,policyRevision:policy.revision,startedAt:r.startedAt,closedAt:r.closedAt,appliedAt:now,roundCount:r.rounds.length,updates};
}
function applicationResult(row){
 return {status:"applied",leagueId:row.league_id,scrimId:row.scrim_id,seasonId:row.season_id,resultSha256:row.result_sha256,evidenceRevision:row.evidence_revision,policyRevision:row.policy_revision,appliedAt:row.applied_at,updates:JSON.parse(row.updates_json)};
}
// Only the authoritative reader can supply the production input. There is
// no injected reader, user-supplied placement or public mutation endpoint.
// Currently the reader and database commissioning lock both fail closed.
export async function applyScrimElo(db,bucket,{leagueId,scrimId}){
 if(!key(leagueId)||!key(scrimId))fail("invalid_elo_scope");
 const scope={leagueId,scrimId},input=await readScrimEconomyInput(db,scope);
 if(input.status!=="accepted"||input.ratingAllowed!==true)return {status:"blocked",blockers:input.blockers??["elo_authoritative_placement_required"],updates:[]};
 const compare=row=>{
  if(row.result_sha256!==input.resultSha256||row.evidence_revision!==input.result?.evidenceRevision)fail("elo_application_source_conflict");
  return applicationResult(row);
 };
 const old=await application(db,scope);if(old)return compare(old);
 const p=await prepareScrimEloApplication(db,input);
 try{
 await db.prepare("INSERT INTO scrim_elo_applications(league_id,scrim_id,season_id,result_sha256,plan_sha256,evidence_revision,validity_revision,policy_revision,started_at,closed_at,applied_at,round_count,updates_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.leagueId,p.scrimId,p.seasonId,p.resultSha256,p.planSha256,p.evidenceRevision,p.validityRevision,p.policyRevision,p.startedAt,p.closedAt,p.appliedAt,p.roundCount,JSON.stringify(p.updates)).run();
 }catch(e){const concurrent=await application(db,scope);if(concurrent)return compare(concurrent);throw e;}
 return compare(await application(db,scope));
}
