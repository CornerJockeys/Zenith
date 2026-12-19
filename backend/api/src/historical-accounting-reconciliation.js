import {readCompetitionEvent} from "./league-competition-events.js";
import {readEligibility} from "./competition-eligibility.js";
import {easternSalaryCutoff} from "./weekly-salary-snapshot.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {assessSalaryCap} from "./roster-salary-cap.js";
const fail=x=>{throw Error(x)};
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,"0")).join("");
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
function scope(a){
 if(!key(a.leagueId)||!["match","salary"].includes(a.targetKind)||a.targetKind==="match"&&!key(a.matchId)||a.targetKind==="salary"&&(!key(a.seasonId)||!pos(a.calendarRevision)||!key(a.weekKey)))fail("invalid_historical_accounting_scope");
 return [a.leagueId,a.targetKind,a.targetKind==="match"?a.matchId:JSON.stringify([a.seasonId,a.calendarRevision,a.weekKey])];
}
async function authorize(db,a){
 scope(a);if(!pos(a.actorTmidNumber)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
}
const context=(db,a)=>db.prepare("SELECT * FROM historical_accounting_context WHERE league_id=? AND target_kind=? AND target_key=?").bind(...scope(a)).first();
const latest=(db,a)=>db.prepare("SELECT * FROM historical_accounting_reviews WHERE league_id=? AND target_kind=? AND target_key=? ORDER BY revision DESC LIMIT 1").bind(...scope(a)).first();
function bounded(kind,source,raw){
 if(raw.length>500000||kind==="match"&&(source.creditCases.length>100||source.eligibilityReviews.length>500||source.creditCases.some(c=>c.clearances.length>100||c.reinstatements.length>100))||kind==="salary"&&(source.entries.length>1000||source.history.length>2000))fail("historical_accounting_coverage_limit");
}
async function matchAssessment(db,bucket,a,s){
 const event=await readCompetitionEvent(db,bucket,{leagueId:a.leagueId,eventId:s.eventId}),m=event.scope;
 if(event.matchId!==a.matchId||m.origin!=="at_source"||!pos(m.scheduledStartAt)||!key(m.fixtureDivision))fail("historical_accounting_source_unconfirmed");
 const e=await readEligibility(db,{leagueId:a.leagueId,seasonId:m.seasonId,division:m.fixtureDivision,asOf:m.scheduledStartAt});
 const frozen=event.snapshot?.resolution?.calculatedPermissions??null;
 const rows=e.rows.filter(x=>[m.homeTeamKey,m.awayTeamKey].includes(x.franchiseKey)).map(x=>({tmidNumber:x.tmidNumber,franchiseKey:x.franchiseKey,slotKey:x.slotKey,eligibilityEpoch:x.eligibilityEpoch,reviewEffectiveAt:x.reviewEffectiveAt,reviewedTmidNumber:x.reviewedTmidNumber,currentHistoricalEligibility:x.eligible,frozenCalculatedEligibility:frozen?.eligibilityEnabled?frozen.rows.find(p=>p.tmidNumber===x.tmidNumber)?.eligible??null:null}));
 return {schema:"zenith.historical-match-accounting.v1",eventId:s.eventId,sourceId:event.sourceId,sourceIssues:event.issues,fixture:m,
 suspensionCases:s.creditCases.map(x=>({...x,remainingRecorded:Math.max(0,x.requiredMatches-x.servedMatches),remainingIfAllDisputedExcluded:Math.max(0,x.requiredMatches-(x.servedMatches-x.disputedCredits)),requiresPolicyReview:x.disputedCredits>0,automaticResuspensionAllowed:false})),
 eligibility:{rows,complete:e.complete,issues:e.issues,frozenCalculatedPermissions:frozen,reviewedSourceReferences:s.eligibilityReviews,sourceLinkage:"unstructured_reference_not_proof",retroactiveDecisionAllowed:false},
 frozenSalaryAssessment:event.snapshot?.resolution?.salaryVerification??null,automaticRosterChangeAllowed:false,promotionAllowed:false};
}
export function candidateSalaryEntries(source,cutoff){
 const by=new Map();
 for(const h of source.history)if(h.effectiveAt<=cutoff&&h.recordedAt<=cutoff){const old=by.get(h.tmidNumber);if(!old||h.salaryRevision>old.salaryRevision)by.set(h.tmidNumber,{tmidNumber:h.tmidNumber,salaryRevision:h.salaryRevision,salaryHalfUnits:h.salaryHalfUnits,effectiveAt:h.effectiveAt});}
 return [...by.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber);
}
async function salaryAssessment(db,a,s){
 const i=a.selection??{},cutoffLocal=i.cutoffLocal??s.cutoffLocal,cutoff=easternSalaryCutoff(cutoffLocal);
 if(cutoff<s.calendarCreatedAt||cutoff>s.weekStartsAt)fail("invalid_historical_accounting_cutoff");
 const original=candidateSalaryEntries(s,s.cutoffAt);
 if(s.entries.length!==s.entryCount||JSON.stringify(original)!==JSON.stringify(s.entries))fail("historical_accounting_snapshot_unconfirmed");
 const candidate=candidateSalaryEntries(s,cutoff),old=new Map(s.entries.map(x=>[x.tmidNumber,x])),next=new Map(candidate.map(x=>[x.tmidNumber,x]));
 const differences=[...new Set([...old.keys(),...next.keys()])].sort((a,b)=>a-b).flatMap(id=>{const before=old.get(id)??null,after=next.get(id)??null;return JSON.stringify(before)===JSON.stringify(after)?[]:[{tmidNumber:id,before,after}];});
 let cap=null;
 if(i.asOf!=null||i.division!=null||i.franchiseKey!=null){
  if(!pos(i.asOf)||i.asOf<s.weekStartsAt||i.asOf>=s.weekEndsAt||!key(i.division)||!key(i.franchiseKey))fail("invalid_historical_accounting_scope");
  const [p,r]=await Promise.all([getSeasonCompetitionPolicy(db,a.leagueId,a.seasonId,i.asOf),getSeasonDivisionRoster(db,a.leagueId,a.seasonId,i.asOf)]);
  const group=r?.roster?.groups.find(g=>g.division===i.division&&g.franchiseKey===i.franchiseKey),rule=p?.policy?.salaryCap?.divisions?.[i.division];
  if(!p||!r||r.policyRevision!==p.revision||!group||!rule)fail("historical_accounting_cap_context_unconfirmed");
  cap={asOf:i.asOf,division:i.division,franchiseKey:i.franchiseKey,policyRevision:p.revision,rosterRevision:r.revision,original:assessSalaryCap({rule,group,salaries:s.entries}),candidate:assessSalaryCap({rule,group,salaries:candidate})};
 }
 return {schema:"zenith.historical-salary-accounting.v1",originalCutoffLocal:s.cutoffLocal,originalCutoffAt:s.cutoffAt,candidateCutoffLocal:cutoffLocal,candidateCutoffAt:cutoff,originalEntryCount:s.entryCount,candidateEntryCount:candidate.length,differences,cap,promotionAllowed:false,officialSnapshotChanged:false};
}
export async function previewHistoricalAccounting(db,bucket,a){
 await authorize(db,a);
 const generation=await gen(db,a.leagueId),c=await context(db,a);if(!c)fail("historical_accounting_target_not_found");
 const s=JSON.parse(c.source_context);bounded(a.targetKind,s,c.source_context);
 const prior=await latest(db,a),assessment=a.targetKind==="match"?await matchAssessment(db,bucket,a,s):await salaryAssessment(db,a,s);
 if(JSON.stringify(assessment).length>500000)fail("historical_accounting_coverage_limit");
 if(generation!==await gen(db,a.leagueId)||c.source_context!==(await context(db,a))?.source_context)fail("historical_accounting_context_changed");
 const preview={leagueId:a.leagueId,seasonId:c.season_id,targetKind:a.targetKind,targetKey:c.target_key,actorTmidNumber:a.actorTmidNumber,generation,revision:(prior?.revision??0)+1,sourceContextSha256:await digest(s),assessment};
 return {...preview,previewHash:await digest(preview),sourceContext:c.source_context,previousReview:prior?{revision:prior.revision,stale:prior.expected_generation!==generation||prior.source_context!==c.source_context}:null};
}
export async function recordHistoricalAccounting(db,bucket,a){
 await authorize(db,a);const i=a.input;
 if(i?.confirm!==true||i.attestNoPromotion!==true||typeof i.previewHash!=="string"||!/^[a-f0-9]{64}$/.test(i.previewHash)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_historical_accounting_confirmation");
 const reason=i.reason.trim(),lookup=()=>db.prepare("SELECT * FROM historical_accounting_reviews WHERE league_id=? AND target_kind=? AND target_key=? AND actor_tmid_number=? AND preview_sha256=?").bind(...scope(a),a.actorTmidNumber,i.previewHash).first();
 const exact=r=>{if(!r||r.reason!==reason)fail("historical_accounting_context_changed");return {revision:r.revision,previewHash:r.preview_sha256,assessment:JSON.parse(r.assessment_json),promotionAllowed:false};};
 const old=await lookup();if(old)return exact(old);
 const p=await previewHistoricalAccounting(db,bucket,{...a,selection:i.selection??null});if(p.previewHash!==i.previewHash)fail("historical_accounting_context_changed");
 try{await db.prepare("INSERT INTO historical_accounting_reviews(league_id,season_id,target_kind,target_key,revision,expected_generation,source_context,assessment_json,preview_sha256,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.leagueId,p.seasonId,p.targetKind,p.targetKey,p.revision,p.generation,p.sourceContext,JSON.stringify(p.assessment),p.previewHash,a.actorTmidNumber,reason,Math.floor(Date.now()/1000)).run();}
 catch(e){const concurrent=await lookup();if(concurrent)return exact(concurrent);if(/historical_accounting_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("historical_accounting_context_changed");throw e;}
 return exact(await lookup());
}
export async function readHistoricalAccounting(db,a){
 await authorize(db,a);if(!pos(a.revision))fail("invalid_historical_accounting_scope");
 const generation=await gen(db,a.leagueId),c=await context(db,a),r=await db.prepare("SELECT * FROM historical_accounting_reviews WHERE league_id=? AND target_kind=? AND target_key=? AND revision=?").bind(...scope(a),a.revision).first();
 if(!r)fail("historical_accounting_review_not_found");
 const source=JSON.parse(r.source_context),assessment=JSON.parse(r.assessment_json),preview={leagueId:r.league_id,seasonId:r.season_id,targetKind:r.target_kind,targetKey:r.target_key,actorTmidNumber:r.actor_tmid_number,generation:r.expected_generation,revision:r.revision,sourceContextSha256:await digest(source),assessment};
 if(assessment.promotionAllowed!==false||await digest(preview)!==r.preview_sha256)fail("historical_accounting_integrity_failure");
 if(generation!==await gen(db,a.leagueId)||(await context(db,a))?.source_context!==c?.source_context)fail("historical_accounting_context_changed");
 return {...preview,source,previewHash:r.preview_sha256,reason:r.reason,recordedAt:r.recorded_at,stale:!c||r.expected_generation!==generation||c.source_context!==r.source_context,promotionAllowed:false};
}
