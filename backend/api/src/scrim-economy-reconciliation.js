import {previewEloSeasonReplay} from "./elo-replay-preview.js";
import {seedEloState} from "./scrim-elo.js";
const fail=x=>{throw Error(x)};
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,"0")).join("");
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
async function authorize(db,a){
 if(!key(a.leagueId)||!key(a.seasonId))fail("invalid_economy_reconciliation_scope");
 if(!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
}
const context=(db,a)=>db.prepare("SELECT source_context FROM scrim_economy_reconciliation_context WHERE league_id=? AND season_id=?").bind(a.leagueId,a.seasonId).first();
const last=(db,a)=>db.prepare("SELECT * FROM scrim_economy_reconciliation_runs WHERE league_id=? AND season_id=? ORDER BY revision DESC LIMIT 1").bind(a.leagueId,a.seasonId).first();
export function buildScrimEconomyReconciliationPlan(source){
 const sessions=source.sessions.map(s=>{
  const stale=(sha,rev,close)=>sha!==null&&(s.status!=="closed"||s.holdRevision!==null||sha!==s.acceptedSha256||rev!==s.evidenceRevision||close!==s.closedAt);
  const eloStale=stale(s.eloSourceSha256,s.eloEvidenceRevision,s.eloClosedAt),pointStale=stale(s.pointSourceSha256,s.pointEvidenceRevision,s.pointClosedAt)||s.pointSourceSha256!==null&&s.pointLedgerCount!==s.pointParticipants;
  const ratingUnknown=s.policy==="competitive"&&s.status!=="cancelled"&&s.validityEnabled===null,pointsUnknown=s.policy!=="development"&&s.status==="closed"&&s.validityEnabled===null;
  const ratingExpected=s.policy==="competitive"&&s.validityEnabled===1&&s.ratingAllowed===1&&s.status!=="cancelled",pointsExpected=s.policy!=="development"&&s.validityEnabled===1&&s.eligibilityPoints>0&&s.status==="closed";
  return {scrimId:s.scrimId,holdRevision:s.holdRevision,elo:eloStale?"stale":s.eloSourceSha256!==null?"requires_authoritative_replay":ratingUnknown?"policy_unconfirmed":ratingExpected?"awaiting_source":"not_applicable",points:pointStale?"stale":s.pointSourceSha256!==null?"requires_authoritative_reconciliation":pointsUnknown?"policy_unconfirmed":pointsExpected?"awaiting_source":"not_applicable",existingPoints:s.points,existingParticipantCredits:s.pointLedgerCount};
 });
 const rated=sessions.filter(s=>s.elo!=="not_applicable"),points=sessions.filter(s=>s.points!=="not_applicable");
 // Seeds are the only reconstructible ratings until an authoritative ordered
 // placement adapter exists. Never replay from final deltas or podium guesses.
 let seedOnlyReplay=null;
 if(!rated.length){
  const seeds=source.seeds.map(s=>{const p=source.policies.find(p=>p.revision===s.policyRevision),seed=p&&seedEloState(s.tmidNumber,p.policy);if(!seed||seed.rating!==s.rating||Number(seed.provisional)!==s.provisional||p.effectiveAt>s.effectiveAt)fail("economy_reconciliation_seed_unconfirmed");return {...s,policy:p.policy};});
  seedOnlyReplay=previewEloSeasonReplay({coverageComplete:true,seeds,sessions:[]});
 }
 return {schema:"zenith.scrim-economy-reconciliation-plan.v1",sessions,elo:{affectedSessions:rated.length,staleSessions:rated.filter(s=>s.elo==="stale").length,seedOnlyReplay,replayBlocked:rated.length>0},points:{affectedSessions:points.length,staleSessions:points.filter(s=>s.points==="stale").length,adjustments:null},salaryChanged:false,eligibilityChanged:false,promotionAllowed:false,blockers:["scrim_authoritative_source_uncommissioned","economic_replay_promotion_uncommissioned"]};
}
export async function previewScrimEconomyReconciliation(db,a){
 await authorize(db,a);
 const generation=await gen(db,a.leagueId),ctx=await context(db,a);if(!ctx)fail("economy_reconciliation_season_not_found");
 const source=JSON.parse(ctx.source_context);
 if(source.sessions.length>500||source.seeds.length>1000||source.policies.length>200||ctx.source_context.length>500000)fail("economy_reconciliation_coverage_limit");
 const prior=await last(db,a),plan=buildScrimEconomyReconciliationPlan(source),revision=(prior?.revision??0)+1;
 if(JSON.stringify(plan).length>500000)fail("economy_reconciliation_coverage_limit");
 if(generation!==await gen(db,a.leagueId)||ctx.source_context!==(await context(db,a))?.source_context)fail("economy_reconciliation_context_changed");
 const preview={leagueId:a.leagueId,seasonId:a.seasonId,actorTmidNumber:a.actorTmidNumber,generation,revision,sourceContextSha256:await digest(source),plan};
 return {...preview,previewHash:await digest(preview),sourceContext:ctx.source_context,previousRun:prior?{revision:prior.revision,recordedAt:prior.recorded_at,stale:prior.source_context!==ctx.source_context||prior.expected_generation!==generation,previewHash:prior.preview_sha256}:null};
}
export async function recordScrimEconomyReconciliation(db,a){
 await authorize(db,a);
 const i=a.input;
 if(i?.confirm!==true||i.attestNoCredit!==true||typeof i.previewHash!=="string"||!/^[a-f0-9]{64}$/.test(i.previewHash)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_economy_reconciliation_confirmation");
 const reason=i.reason.trim(),lookup=()=>db.prepare("SELECT * FROM scrim_economy_reconciliation_runs WHERE league_id=? AND season_id=? AND actor_tmid_number=? AND preview_sha256=?").bind(a.leagueId,a.seasonId,a.actorTmidNumber,i.previewHash).first();
 const exact=r=>{if(!r||r.reason!==reason)fail("economy_reconciliation_context_changed");return {revision:r.revision,previewHash:r.preview_sha256,plan:JSON.parse(r.plan_json),promotionAllowed:false};};
 const existing=await lookup();if(existing)return exact(existing);
 const p=await previewScrimEconomyReconciliation(db,a);if(p.previewHash!==i.previewHash)fail("economy_reconciliation_context_changed");
 try{
 await db.prepare("INSERT INTO scrim_economy_reconciliation_runs(league_id,season_id,revision,expected_generation,source_context,plan_json,preview_sha256,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.seasonId,p.revision,p.generation,p.sourceContext,JSON.stringify(p.plan),p.previewHash,a.actorTmidNumber,reason,Math.floor(Date.now()/1000)).run();
 }catch(e){const concurrent=await lookup();if(concurrent)return exact(concurrent);if(/economy_reconciliation_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("economy_reconciliation_context_changed");throw e;}
 return exact(await lookup());
}

// Explicit immutable historical revision retrieval; never use as live credit.
export async function readScrimEconomyReconciliationRun(db,a){
 await authorize(db,a);
 if(!Number.isSafeInteger(a.revision)||a.revision<1)fail("invalid_economy_reconciliation_scope");
 const generation=await gen(db,a.leagueId),ctx=await context(db,a);
 const row=await db.prepare("SELECT * FROM scrim_economy_reconciliation_runs WHERE league_id=? AND season_id=? AND revision=?").bind(a.leagueId,a.seasonId,a.revision).first();
 if(!row||!ctx)fail("economy_reconciliation_run_not_found");
 const source=JSON.parse(row.source_context),plan=JSON.parse(row.plan_json);
 const preview={leagueId:a.leagueId,seasonId:a.seasonId,actorTmidNumber:row.actor_tmid_number,generation:row.expected_generation,revision:row.revision,sourceContextSha256:await digest(source),plan};
 if(plan.promotionAllowed!==false||await digest(preview)!==row.preview_sha256)fail("economy_reconciliation_integrity_failure");
 if(generation!==await gen(db,a.leagueId)||ctx.source_context!==(await context(db,a))?.source_context)fail("economy_reconciliation_context_changed");
 return {...preview,previewHash:row.preview_sha256,reason:row.reason,recordedAt:row.recorded_at,source,stale:row.source_context!==ctx.source_context||row.expected_generation!==generation,promotionAllowed:false};
}
