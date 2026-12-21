import {normalizeInitialPlacementPolicy,previewPlayerInitialPlacement,previewInitialPlacement} from './season-placement.js';
import {normalizeFfaEloPolicy} from './scrim-ffa-elo.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const nowSeconds=()=>Math.floor(Date.now()/1000);
async function admin(db,args,player=false){
 if(!key(args.leagueId)||!key(args.seasonId)||player&&!int(args.tmidNumber,1))fail('invalid_season_rating_input');
 if(!int(args.actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(args.leagueId,args.actorTmidNumber).first())fail('league_admin_required');
}
function reason(input){
 if(input?.confirm!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.trim().length>500)fail('invalid_season_rating_input');
 return input.reason.trim();
}
const policyRow=(db,a)=>db.prepare('SELECT * FROM season_rating_opening_policies WHERE league_id=? AND season_id=? AND revision=1').bind(a.leagueId,a.seasonId).first();
const seedRow=(db,a)=>db.prepare('SELECT * FROM season_rating_seeds WHERE league_id=? AND season_id=? AND tmid_number=?').bind(a.leagueId,a.seasonId,a.tmidNumber).first();
function publicPolicy(r){
 return r?{revision:r.revision,placement:JSON.parse(r.placement_json),ffa:JSON.parse(r.ffa_json),provisionalScrims:r.provisional_scrims,actorTmidNumber:r.actor_tmid_number,reason:r.reason,recordedAt:r.recorded_at}:null;
}
function adminSeed(r){
 return r?{policyRevision:r.policy_revision,rating:r.rating,salary:r.salary_half_units/2,salaryHalfUnits:r.salary_half_units,scrimsPlayed:r.scrims_played,matchesPlayed:r.matches_played,provisional:true,evidenceSha256:r.evidence_sha256,preview:JSON.parse(r.preview_json),actorTmidNumber:r.actor_tmid_number,reason:r.reason,recordedAt:r.recorded_at}:null;
}
export async function readSeasonRatingOpeningPolicy(db,args){
 await admin(db,args);return {schema:'zenith.season-rating-opening-policy.v1',leagueId:args.leagueId,seasonId:args.seasonId,policy:publicPolicy(await policyRow(db,args)),competitiveCreditAllowed:false};
}
export async function recordSeasonRatingOpeningPolicy(db,args,{now=nowSeconds()}={}){
 await admin(db,args);
 const {input,leagueId,seasonId,actorTmidNumber}=args,note=reason(input);
 if(!int(now,1)||input.expectedRevision!==0||!int(input.provisionalScrims,1,1000000))fail('invalid_season_rating_input');
 const placement=JSON.stringify(normalizeInitialPlacementPolicy(input.placement)),ffa=JSON.stringify(normalizeFfaEloPolicy(input.ffa));
 const exact=r=>{
  if(!r||r.placement_json!==placement||r.ffa_json!==ffa||r.provisional_scrims!==input.provisionalScrims||r.actor_tmid_number!==actorTmidNumber||r.reason!==note)fail('season_rating_opening_conflict');
  return publicPolicy(r);
 };
 const old=await policyRow(db,args);if(old)return exact(old);
 try{
  await db.prepare('INSERT INTO season_rating_opening_policies(league_id,season_id,revision,placement_json,ffa_json,provisional_scrims,actor_tmid_number,reason,recorded_at) VALUES(?,?,1,?,?,?,?,?,?)').bind(leagueId,seasonId,placement,ffa,input.provisionalScrims,actorTmidNumber,note,now).run();
 }catch(e){
  const concurrent=await policyRow(db,args);if(concurrent)return exact(concurrent);
  if(/season_rating_opening_conflict|UNIQUE constraint failed/.test(String(e?.message)))fail('season_rating_opening_conflict');throw e;
 }
 return exact(await policyRow(db,args));
}
function canonicalEvidence(e){
 return {source:e.source,accountId:e.accountId.toLowerCase(),observedAt:e.observedAt,trophyPoints:e.trophyPoints,cotdWindowComplete:e.cotdWindowComplete,
 cotdEntries:e.cotdEntries.map(({competitionId,playedAt,division})=>({competitionId,playedAt,division})).sort((a,b)=>a.competitionId<b.competitionId?-1:a.competitionId>b.competitionId?1:0)};
}
async function digest(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');}
async function previewContext(db,args,now){
 const row=await policyRow(db,args);
 if(!row)fail('season_rating_policy_required');
 const {input}=args;
 if(input?.expectedPolicyRevision!==row.revision||!int(now,1)||row.recorded_at>now)fail('season_rating_opening_conflict');
 const policy=JSON.parse(row.placement_json);
 const result=await previewPlayerInitialPlacement(db,{...args,input:{policy,evidence:input.evidence}},{asOf:now});
 const evidenceJson=JSON.stringify(canonicalEvidence(input.evidence));
 const hash=await digest(evidenceJson);
 return {result,evidenceJson,hash,policy:publicPolicy(row)};
}
export async function previewSeasonRatingSeed(db,args,{now=nowSeconds()}={}){
 await admin(db,args,true);
 const current=await seedRow(db,args);
 if(current)return {schema:'zenith.season-rating-seed-preview.v1',status:'already_seeded',entry:adminSeed(current),competitiveCreditAllowed:false};
 const p=await previewContext(db,args,now);
 return {schema:'zenith.season-rating-seed-preview.v1',status:p.result.status,policyRevision:p.policy.revision,evidenceSha256:p.hash,placement:p.result,competitiveCreditAllowed:false};
}
export async function readSeasonRatingSeed(db,args){
 await admin(db,args,true);
 return {schema:'zenith.season-rating-seed.v1',leagueId:args.leagueId,seasonId:args.seasonId,tmidNumber:args.tmidNumber,entry:adminSeed(await seedRow(db,args)),competitiveCreditAllowed:false};
}
export async function recordSeasonRatingSeed(db,args,{now=nowSeconds()}={}){
 await admin(db,args,true);
 const {input,leagueId,seasonId,tmidNumber,actorTmidNumber}=args,note=reason(input);
 if(!int(now,1)||input.expectedPolicyRevision!==1||!int(input.expectedRating,0,2000)||input.expectedRating%5!==0||typeof input.expectedEvidenceSha256!=='string'||!/^[0-9a-f]{64}$/.test(input.expectedEvidenceSha256))fail('invalid_season_rating_input');
 const exact=async r=>{
  const policy=await policyRow(db,args);
  if(!policy||!r||r.actor_tmid_number!==actorTmidNumber||r.reason!==note||r.policy_revision!==input.expectedPolicyRevision||r.rating!==input.expectedRating||r.evidence_sha256!==input.expectedEvidenceSha256)fail('season_rating_seed_conflict');
  // Validate against the original timestamp, so a lost response is retryable later.
  previewInitialPlacement(JSON.parse(policy.placement_json),input.evidence,{asOf:r.recorded_at});
  if(await digest(JSON.stringify(canonicalEvidence(input.evidence)))!==r.evidence_sha256)fail('season_rating_seed_conflict');
  return adminSeed(r);
 };
 const old=await seedRow(db,args);if(old)return exact(old);
 const p=await previewContext(db,args,now),candidate=p.result.candidate;
 if(!candidate||p.hash!==input.expectedEvidenceSha256||candidate.rating!==input.expectedRating)fail('season_rating_seed_conflict');
 try{
  await db.prepare('INSERT INTO season_rating_seeds(league_id,season_id,tmid_number,policy_revision,rating,salary_half_units,evidence_json,evidence_sha256,preview_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(leagueId,seasonId,tmidNumber,p.policy.revision,candidate.rating,candidate.salaryHalfUnits,p.evidenceJson,p.hash,JSON.stringify(p.result),actorTmidNumber,note,now).run();
 }catch(e){
  const concurrent=await seedRow(db,args);if(concurrent)return exact(concurrent);
  if(/season_rating_seed_conflict|salary_revision_conflict|UNIQUE constraint failed/.test(String(e?.message)))fail('season_rating_seed_conflict');throw e;
 }
 return exact(await seedRow(db,args));
}
