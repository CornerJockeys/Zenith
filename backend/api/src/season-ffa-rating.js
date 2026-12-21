import {previewFfaScrimElo} from './scrim-ffa-elo.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const application=(db,a)=>db.prepare('SELECT * FROM season_ffa_rating_applications WHERE league_id=? AND scrim_id=?').bind(a.leagueId,a.scrimId).first();
const stale=(db,a)=>db.prepare('SELECT 1 AS stale FROM stale_season_ffa_rating WHERE league_id=? AND season_id=?').bind(a.leagueId,a.seasonId).first();
const state=(db,a)=>db.prepare('SELECT * FROM current_season_ffa_rating WHERE league_id=? AND season_id=? AND tmid_number=?').bind(a.leagueId,a.seasonId,a.tmidNumber).first();
export async function readSeasonFfaRating(db,a){
 if(!key(a.leagueId)||!key(a.seasonId)||!int(a.tmidNumber,1))fail('invalid_season_ffa_scope');
 const row=await state(db,a);
 const held=await stale(db,a);
 return {schema:'zenith.season-ffa-rating-state.v1',leagueId:a.leagueId,seasonId:a.seasonId,tmidNumber:a.tmidNumber,status:held?'stale_history':row?'initialized':'uninitialized',entry:held||!row?null:{rating:row.rating,scrimsPlayed:row.scrims_played,matchesPlayed:row.matches_played,provisional:row.provisional===1,effectiveAt:row.effective_at},liveRatingApplicationAvailable:false};
}
// Proposed accepted FFA contract, not yet emitted by a commissioned source.
// This exported planner is read-only; caller-supplied input is never accepted
// by the writer, and development/scoring-review artifacts are not authority.
export async function prepareSeasonFfaRatingApplication(db,input,{now=clock()}={}){
 const r=input?.result;
 if(input?.schema!=='zenith.scrim-economy-input.v1'||input.status!=='accepted'||input.ratingAllowed!==true||input.policy!=='competitive'||!sha(input.resultSha256)
 ||r?.schema!=='zenith.scrim-accepted-ffa-placement.v1'||r.leagueId!==input.leagueId||r.scrimId!==input.scrimId||r.seasonId!==input.seasonId||r.queueKey!==input.queueKey||r.policy!==input.policy
 ||![r.leagueId,r.scrimId,r.seasonId,r.queueKey].every(key)||!sha(r.planSha256)||!int(r.evidenceRevision,0)||!int(r.validityRevision,1)||!int(r.startedAt,1)||!int(r.closedAt,r.startedAt)||!int(now,r.closedAt))fail('season_ffa_authoritative_result_required');
 const ctx=await db.prepare(`SELECT s.*,r.result_sha256,r.verified_at,r.rating_applied_at,f.plan_sha256,f.plan_json,
 b.revision AS validity_revision,v.scoring_json,v.team_size,v.enabled,v.rating_allowed,a.started_at,
 p.revision AS policy_revision,p.ffa_json,p.provisional_scrims,p.recorded_at AS policy_recorded_at,z.status AS season_status,z.ends_at
 FROM scrim_intake_sessions s JOIN scrim_accepted_results r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id
 JOIN scrim_frozen_plans f ON f.league_id=s.league_id AND f.scrim_id=s.scrim_id
 JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id AND b.plan_sha256=f.plan_sha256 AND b.season_id=s.season_id AND b.queue_key=s.queue_key AND b.policy=s.policy
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=f.plan_sha256
 JOIN season_rating_opening_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id
 JOIN seasons z ON z.league_id=s.league_id AND z.season_id=s.season_id
 WHERE s.league_id=? AND s.scrim_id=? AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id)
 AND NOT EXISTS(SELECT 1 FROM scrim_elo_applications l WHERE l.league_id=s.league_id AND l.scrim_id=s.scrim_id)`).bind(r.leagueId,r.scrimId).first();
 if(!ctx||ctx.season_id!==r.seasonId||ctx.queue_key!==r.queueKey||ctx.policy!=='competitive'||ctx.status!=='closed'||ctx.evidence_revision!==r.evidenceRevision||ctx.closed_at!==r.closedAt||ctx.result_sha256!==input.resultSha256||ctx.rating_applied_at!==null||!int(ctx.verified_at,r.closedAt,now)||ctx.plan_sha256!==r.planSha256||ctx.validity_revision!==r.validityRevision||ctx.started_at!==r.startedAt||ctx.started_at<ctx.created_at||ctx.season_status!=='active'||ctx.ends_at!==null&&r.closedAt>=ctx.ends_at||ctx.policy_recorded_at>ctx.created_at||ctx.enabled!==1||ctx.rating_allowed!==1||ctx.team_size!==1||JSON.parse(ctx.scoring_json??'null')?.method!=='ffa_map_placement_v1'||JSON.parse(ctx.plan_json)?.sidePolicyVersion!=='ffa-slot-order-v1'||await stale(db,r))fail('season_ffa_context_changed');
 const field=(await db.prepare('SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? ORDER BY tmid_number').bind(r.leagueId,r.scrimId).all()).results??[];
 if(field.length!==4)fail('season_ffa_authoritative_result_required');
 const states=await Promise.all(field.map(async p=>{
  const s=await state(db,{leagueId:r.leagueId,seasonId:r.seasonId,tmidNumber:p.tmid_number});
  if(!s||s.effective_at>=r.startedAt)fail('season_ffa_prior_changed');
  return {tmidNumber:p.tmid_number,rating:s.rating,scrimsPlayed:s.scrims_played};
 }));
 // Reuse exactly the existing mathematical routine, with finish order from
 // the proposed accepted contract, never an admin-entered score or raw receipt.
 const c=previewFfaScrimElo(JSON.parse(ctx.ffa_json),states,{schema:'zenith.scrim-ffa-scoring-candidate.v1',rules:{method:'ffa_map_placement_v1'},status:'calculated',findings:[],finishOrder:r.finishOrder,scoringVerified:false,competitiveCreditAllowed:false});
 const updates=c.updates.map(u=>({...u,provisional:u.newScrimsPlayed<ctx.provisional_scrims}));
 return {leagueId:r.leagueId,scrimId:r.scrimId,seasonId:r.seasonId,policyRevision:ctx.policy_revision,resultSha256:input.resultSha256,planSha256:r.planSha256,evidenceRevision:r.evidenceRevision,validityRevision:r.validityRevision,startedAt:r.startedAt,closedAt:r.closedAt,appliedAt:now,updates};
}
export async function applySeasonFfaRating(db,bucket,a){
 if(!key(a.leagueId)||!key(a.scrimId))fail('invalid_season_ffa_scope');
 const {readScrimEconomyInput}=await import('./scrim-scoring-review.js');
 const input=await readScrimEconomyInput(db,a,bucket);
 if(input.status!=='accepted'||input.ratingAllowed!==true)return {status:'blocked',blockers:input.blockers??['season_ffa_authoritative_result_required'],updates:[]};
 const exact=async row=>{
  if(row.result_sha256!==input.resultSha256||row.season_id!==input.seasonId||row.evidence_revision!==input.result?.evidenceRevision||row.plan_sha256!==input.result?.planSha256||await stale(db,{leagueId:row.league_id,seasonId:row.season_id}))fail('season_ffa_context_changed');
  return {status:'applied',leagueId:row.league_id,seasonId:row.season_id,scrimId:row.scrim_id,updates:JSON.parse(row.updates_json),appliedAt:row.applied_at};
 };
 const old=await application(db,a);if(old)return exact(old);
 const p=await prepareSeasonFfaRatingApplication(db,input);
 try{
  await db.prepare('INSERT INTO season_ffa_rating_applications(league_id,scrim_id,season_id,policy_revision,result_sha256,plan_sha256,evidence_revision,validity_revision,started_at,closed_at,applied_at,updates_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(p.leagueId,p.scrimId,p.seasonId,p.policyRevision,p.resultSha256,p.planSha256,p.evidenceRevision,p.validityRevision,p.startedAt,p.closedAt,p.appliedAt,JSON.stringify(p.updates)).run();
 }catch(e){const concurrent=await application(db,a);if(concurrent)return exact(concurrent);throw e;}
 return exact(await application(db,a));
}
