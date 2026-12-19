import {normalizeEloPolicy,seedEloState} from "./scrim-elo.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
function scope(args,player=false){
 if(!key(args.leagueId)||!key(args.seasonId)||player&&!int(args.tmidNumber,1))fail("invalid_elo_scope");
}
async function admin(db,{leagueId,actorTmidNumber}){
 if(!int(actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
}
const reasonOf=input=>{
 if(input?.confirm!==true||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_elo_confirmation");
 return input.reason.trim();
};
function policyRow(r){
 return r?{schema:"zenith.elo-policy.v1",seasonId:r.season_id,revision:r.revision,effectiveAt:r.effective_at,recordedAt:r.recorded_at,actorTmidNumber:r.actor_tmid_number,reason:r.reason,policy:normalizeEloPolicy(JSON.parse(r.policy_json))}:null;
}
export async function readEloPolicy(db,args,asOf=null){
 scope(args);if(asOf!==null&&!int(asOf,1))fail("invalid_elo_scope");
 return policyRow(await db.prepare("SELECT * FROM scrim_elo_policies WHERE league_id=? AND season_id=?"+(asOf===null?"":" AND effective_at<=?")+" ORDER BY revision DESC LIMIT 1").bind(args.leagueId,args.seasonId,...(asOf===null?[]:[asOf])).first());
}
export async function recordEloPolicy(db,args,{now=clock()}={}){
 scope(args);await admin(db,args);
 const {leagueId,seasonId,actorTmidNumber,input}=args,reason=reasonOf(input);
 if(!int(now,1)||!int(input.expectedRevision,0)||!int(input.effectiveAt,now))fail("invalid_elo_confirmation");
 const policy=normalizeEloPolicy(input.policy),latest=await readEloPolicy(db,args);
 if(input.expectedRevision!==(latest?.revision??0)||input.effectiveAt<=(latest?.effectiveAt??0))fail("elo_policy_revision_conflict");
 const revision=input.expectedRevision+1;
 try{
 await db.prepare("INSERT INTO scrim_elo_policies(league_id,season_id,revision,effective_at,policy_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,revision,input.effectiveAt,JSON.stringify(policy),actorTmidNumber,reason,now).run();
 }catch(e){if(/elo_policy_revision_conflict|UNIQUE constraint failed/.test(String(e?.message??"")))fail("elo_policy_revision_conflict");throw e;}
 return readEloPolicy(db,args,input.effectiveAt);
}
function ledgerRow(r){
 return r?{sequence:r.sequence,policyRevision:r.policy_revision,kind:r.entry_kind,effectiveAt:r.effective_at,recordedAt:r.recorded_at,priorRating:r.prior_rating,priorRoundsPlayed:r.prior_rounds,rating:r.rating,roundsPlayed:r.rounds_played,provisional:r.provisional===1,sourceScrimId:r.source_scrim_id,sourceResultSha256:r.source_result_sha256,actorTmidNumber:r.actor_tmid_number,reason:r.reason}:null;
}
const seedRow=(db,{leagueId,seasonId,tmidNumber})=>db.prepare("SELECT * FROM scrim_elo_ledger WHERE league_id=? AND season_id=? AND tmid_number=? AND sequence=1").bind(leagueId,seasonId,tmidNumber).first();
export async function initializeEloPlayer(db,args,{now=clock()}={}){
 scope(args,true);await admin(db,args);
 const {leagueId,seasonId,tmidNumber,actorTmidNumber,input}=args,reason=reasonOf(input);
 if(!int(now,1)||!int(input.expectedPolicyRevision,1))fail("invalid_elo_confirmation");
 const exact=r=>{
  if(r.entry_kind!=="seed"||r.actor_tmid_number!==actorTmidNumber||r.reason!==reason||r.policy_revision!==input.expectedPolicyRevision)fail("elo_player_already_initialized");
  return ledgerRow(r);
 };
 const old=await seedRow(db,args);if(old)return exact(old);
 const effective=await readEloPolicy(db,args,now);
 if(!effective)fail("elo_policy_required");
 if(effective.revision!==input.expectedPolicyRevision)fail("elo_seed_context_changed");
 const player=seedEloState(tmidNumber,effective.policy);
 try{
 await db.prepare("INSERT INTO scrim_elo_ledger(league_id,season_id,tmid_number,sequence,policy_revision,entry_kind,effective_at,recorded_at,rating,rounds_played,provisional,actor_tmid_number,reason) VALUES(?,?,?,1,?,'seed',?,?,?,0,?,?,?)").bind(leagueId,seasonId,tmidNumber,effective.revision,now,now,player.rating,Number(player.provisional),actorTmidNumber,reason).run();
 }catch(e){
 const concurrent=await seedRow(db,args);if(concurrent)return exact(concurrent);
 if(String(e?.message??"").includes("elo_seed_context_changed"))fail("elo_seed_context_changed");throw e;
 }
 return exact(await seedRow(db,args));
}
// Never synthesize an initial rating for a missing ledger. Historical callers
// get the exact stored provisional state and applied policy revision.
export async function readEloPlayerState(db,args,{asOf=clock()}={}){
 scope(args,true);if(!int(asOf,1))fail("invalid_elo_scope");
 const {leagueId,seasonId,tmidNumber}=args;
 const entry=ledgerRow(await db.prepare("SELECT * FROM scrim_elo_ledger WHERE league_id=? AND season_id=? AND tmid_number=? AND effective_at<=? ORDER BY effective_at DESC,sequence DESC LIMIT 1").bind(leagueId,seasonId,tmidNumber,asOf).first());
 const stale=await db.prepare("SELECT 1 AS stale FROM scrim_elo_applications a LEFT JOIN scrim_intake_sessions s ON s.league_id=a.league_id AND s.scrim_id=a.scrim_id LEFT JOIN scrim_accepted_results r ON r.league_id=a.league_id AND r.scrim_id=a.scrim_id WHERE a.league_id=? AND a.season_id=? AND a.closed_at<=? AND (s.status IS NOT 'closed' OR s.evidence_revision IS NOT a.evidence_revision OR s.closed_at IS NOT a.closed_at OR r.result_sha256 IS NOT a.result_sha256 OR EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=a.league_id AND h.target_kind='scrim' AND h.target_id=a.scrim_id)) LIMIT 1").bind(leagueId,seasonId,asOf).first();
 return {schema:"zenith.elo-player-state.v1",leagueId,seasonId,tmidNumber,asOf,status:stale?"stale_history":entry?"initialized":"uninitialized",entry:stale?null:entry,liveRatingApplicationAvailable:false};
}
export async function readEloPlayerHistory(db,args,{beforeSequence=null,limit=50}={}){
 scope(args,true);if(beforeSequence!==null&&!int(beforeSequence,1)||!int(limit,1,100))fail("invalid_elo_scope");
 const {leagueId,seasonId,tmidNumber}=args;
 const rows=(await db.prepare("SELECT * FROM scrim_elo_ledger WHERE league_id=? AND season_id=? AND tmid_number=?"+(beforeSequence===null?"":" AND sequence<?")+" ORDER BY sequence DESC LIMIT ?").bind(leagueId,seasonId,tmidNumber,...(beforeSequence===null?[]:[beforeSequence]),limit+1).all()).results??[];
 const entries=rows.slice(0,limit).map(ledgerRow);
 return {schema:"zenith.elo-player-history.v1",leagueId,seasonId,tmidNumber,entries,nextBeforeSequence:rows.length>limit?entries.at(-1).sequence:null,liveRatingApplicationAvailable:false};
}
