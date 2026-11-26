import {buildSlotLineage} from "./competition-usage.js";
const fail=code=>{throw Error(code)};
const pos=v=>Number.isSafeInteger(v)&&v>0;
const text=v=>typeof v==="string"&&v.trim().length>0;
const activeAt=(rows,time)=>rows.filter(r=>r.effectiveAt<=time).at(-1)??null;
const format=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
export function easternDate(seconds){
 if(!pos(seconds)||seconds>253402300799)fail("invalid_eligibility_time");
 const p=Object.fromEntries(format.formatToParts(new Date(seconds*1000)).map(x=>[x.type,x.value]));
 return p.year.padStart(4,"0")+"-"+p.month+"-"+p.day;
}
const day=v=>{
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const ms=Date.parse(v+"T00:00:00Z");
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===v?ms/86400000:null;
};
export function normalizeEligibilityDecision(value){
 if(value?.decision==="ineligible"&&value.eligibleFrom==null&&value.eligibleThrough==null)return {decision:"ineligible",eligibleFrom:null,eligibleThrough:null};
 if(value?.decision==="window"&&day(value.eligibleFrom)!==null&&day(value.eligibleThrough)!==null&&value.eligibleFrom<=value.eligibleThrough)return {decision:"window",eligibleFrom:value.eligibleFrom,eligibleThrough:value.eligibleThrough};
 fail("invalid_eligibility_window");
}
export function evaluateEligibilityWindow(review,asOf){
 const date=easternDate(asOf),unknown={eligible:null,status:"unknown",eligibleFrom:null,eligibleThrough:null,daysRemaining:null,warning:false};
 if(!review)return unknown;
 let v;try{v=normalizeEligibilityDecision(review);}catch{return unknown;}
 if(v.decision==="ineligible")return {...unknown,eligible:false,status:"ineligible"};
 const remaining=day(v.eligibleThrough)-day(date);
 const eligible=date>=v.eligibleFrom&&date<=v.eligibleThrough;
 return {eligible,status:eligible?"eligible":date<v.eligibleFrom?"not_yet_eligible":"expired",eligibleFrom:v.eligibleFrom,eligibleThrough:v.eligibleThrough,daysRemaining:eligible?remaining:null,warning:eligible&&remaining<7};
}
const policyReady=p=>p?.policy?.eligibility?.method==="reviewed_window"&&p.policy.eligibility.timezone==="America/New_York"&&p.policy.eligibility.warningDays===7;
export function calculateEligibility({leagueId,seasonId,division,asOf,policies,rosters,reviews,coverageComplete=false}){
 if(![leagueId,seasonId,division].every(text)||!pos(asOf)||![policies,rosters,reviews].every(Array.isArray))fail("invalid_eligibility_scope");
 const ordered=x=>[...x].sort((a,b)=>a.effectiveAt-b.effectiveAt);
 policies=ordered(policies);rosters=ordered(rosters);
 const p=activeAt(policies,asOf),r=activeAt(rosters,asOf),issues=[],rows=[];
 if(!coverageComplete)issues.push("eligibility_coverage_incomplete");
 if(!policyReady(p))issues.push("eligibility_policy_unconfigured");
 if(!r||r.policyRevision!==p?.revision)issues.push("eligibility_roster_unconfirmed");
 const groups=(r?.roster?.groups??[]).filter(g=>g.division===division);
 if(!groups.length)issues.push("eligibility_division_roster_missing");
 const currentReady=coverageComplete&&policyReady(p)&&r?.policyRevision===p?.revision;
 for(const g of groups){
  const lineage=buildSlotLineage({axis:"eligibility",division,franchiseKey:g.franchiseKey,policies,rosters,asOf});
  issues.push(...lineage.issues);
  if(!Array.isArray(g.slots))issues.push("eligibility_slot_identity_unknown");
  for(const player of g.players){
   const slot=lineage.slots.find(s=>s.slotKey===player.slotKey&&s.present&&s.occupant===player.tmidNumber);
   const candidates=reviews.filter(v=>v.division===division&&v.franchiseKey===g.franchiseKey&&v.slotKey===player.slotKey&&v.epochRevision===slot?.epoch&&v.effectiveAt<=asOf).sort((a,b)=>b.effectiveAt-a.effectiveAt);
   const review=candidates[0]??null;
   const history=review?activeAt(rosters,review.effectiveAt):null,rp=review?activeAt(policies,review.effectiveAt):null;
   const historicalSlot=slot?.history.find(h=>h.rosterRevision===history?.revision);
   const valid=review&&policyReady(rp)&&review.policyRevision===rp?.revision&&history?.policyRevision===rp?.revision&&review.rosterRevision===history?.revision&&historicalSlot?.known&&historicalSlot.epoch===slot.epoch&&historicalSlot.occupant===review.reviewedTmidNumber&&candidates[1]?.effectiveAt!==review.effectiveAt;
   const decision=evaluateEligibilityWindow(currentReady&&slot?.known&&valid?review:null,asOf);
   if(decision.eligible===null)issues.push("eligibility_player_unknown");
   rows.push({tmidNumber:player.tmidNumber,franchiseKey:g.franchiseKey,slotKey:player.slotKey??null,eligibilityEpoch:slot?.epoch??null,...decision,reviewedTmidNumber:decision.eligible===null?null:review.reviewedTmidNumber,reviewEffectiveAt:decision.eligible===null?null:review.effectiveAt,inherited:decision.eligible===null?null:review.reviewedTmidNumber!==player.tmidNumber});
  }
 }
 return {schema:"zenith.eligibility.v1",leagueId,seasonId,division,asOf,date:easternDate(asOf),timezone:"America/New_York",policyRevision:p?.revision??null,rosterRevision:r?.revision??null,coverageComplete:coverageComplete===true,complete:issues.length===0,issues:[...new Set(issues)],rows};
}
export async function readEligibilityHistory(db,{leagueId,seasonId,division,asOf}){
 const load=async(table,column)=>((await db.prepare("SELECT revision,effective_at,"+column+(table==="season_division_rosters"?",policy_revision":"")+" FROM "+table+" WHERE league_id=? AND season_id=? AND effective_at<=? ORDER BY effective_at LIMIT 201").bind(leagueId,seasonId,asOf).all()).results??[]);
 const [pp,rr,v]=await Promise.all([load("season_competition_policies","policy_json"),load("season_division_rosters","roster_json"),db.prepare("SELECT * FROM competition_eligibility_reviews WHERE league_id=? AND season_id=? AND division=? AND effective_at<=? ORDER BY effective_at LIMIT 2001").bind(leagueId,seasonId,division,asOf).all()]);
 const vv=v.results??[];
 return {policies:pp.map(x=>({revision:x.revision,effectiveAt:x.effective_at,policy:JSON.parse(x.policy_json)})),rosters:rr.map(x=>({revision:x.revision,effectiveAt:x.effective_at,policyRevision:x.policy_revision,roster:JSON.parse(x.roster_json)})),reviews:vv.map(x=>({division:x.division,franchiseKey:x.franchise_key,slotKey:x.slot_key,epochRevision:x.epoch_revision,effectiveAt:x.effective_at,policyRevision:x.policy_revision,rosterRevision:x.roster_revision,reviewedTmidNumber:x.reviewed_tmid_number,decision:x.decision,eligibleFrom:x.eligible_from,eligibleThrough:x.eligible_through})),coverageComplete:pp.length<=200&&rr.length<=200&&vv.length<=2000};
}
export async function readEligibility(db,{leagueId,seasonId,division,asOf=Math.floor(Date.now()/1000)}){
 if(![leagueId,seasonId,division].every(text)||!pos(asOf))fail("invalid_eligibility_scope");
 const args={leagueId,seasonId,division,asOf};
 return calculateEligibility({...args,...await readEligibilityHistory(db,args)});
}
export async function recordReviewedEligibility(db,{leagueId,seasonId,division,actorTmidNumber,input},{now=Math.floor(Date.now()/1000)}={}){
 if(![leagueId,seasonId,division].every(text)||!pos(actorTmidNumber)||input?.confirm!==true||!pos(input.effectiveAt)||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!pos(input.expectedEligibilityEpoch)||!pos(input.tmidNumber)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0||![input.franchiseKey,input.slotKey,input.reason,input.sourceReference].every(text)||input.reason.trim().length>500||input.sourceReference.trim().length>500)fail("invalid_eligibility_review");
 if(input.effectiveAt<now&&input.attestHistorical!==true)fail("eligibility_historical_attestation_required");
 if(!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const state=await db.prepare("SELECT s.status,COALESCE(g.generation,0) AS generation FROM seasons s LEFT JOIN verification_config_generations g ON g.league_id=s.league_id WHERE s.league_id=? AND s.season_id=?").bind(leagueId,seasonId).first();
 if(!state||!["planned","registration","active"].includes(state.status))fail("season_not_editable");
 if(state.generation!==input.expectedGeneration)fail("eligibility_context_changed");
 const h=await readEligibilityHistory(db,{leagueId,seasonId,division,asOf:input.effectiveAt});
 const p=activeAt(h.policies,input.effectiveAt),r=activeAt(h.rosters,input.effectiveAt);
 if(!h.coverageComplete||!policyReady(p)||p.revision!==input.expectedPolicyRevision||r?.revision!==input.expectedRosterRevision||r.policyRevision!==p.revision)fail("eligibility_context_changed");
 const lineage=buildSlotLineage({axis:"eligibility",division,franchiseKey:input.franchiseKey,rosters:h.rosters,policies:h.policies,asOf:input.effectiveAt});
 const slot=lineage.slots.find(s=>s.slotKey===input.slotKey&&s.present);
 if(!slot?.known||slot.epoch!==input.expectedEligibilityEpoch||slot.occupant!==input.tmidNumber)fail("eligibility_slot_unconfirmed");
 const decision=normalizeEligibilityDecision(input);
 // Historical reconstruction is allowed for the first attestation only; later
 // backdated changes require the correction workflow, not an ordinary review.
 if(input.effectiveAt<now&&h.reviews.some(v=>v.franchiseKey===input.franchiseKey&&v.slotKey===input.slotKey&&v.epochRevision===slot.epoch))fail("eligibility_history_requires_correction");
 const written=await db.prepare("INSERT INTO competition_eligibility_reviews(league_id,season_id,division,franchise_key,slot_key,epoch_revision,effective_at,policy_revision,roster_revision,reviewed_tmid_number,decision,eligible_from,eligible_through,actor_tmid_number,reason,source_reference,recorded_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0)=? AND EXISTS(SELECT 1 FROM seasons WHERE league_id=? AND season_id=? AND status IN('planned','registration','active'))").bind(leagueId,seasonId,division,input.franchiseKey,input.slotKey,slot.epoch,input.effectiveAt,p.revision,r.revision,input.tmidNumber,decision.decision,decision.eligibleFrom,decision.eligibleThrough,actorTmidNumber,input.reason.trim(),input.sourceReference.trim(),now,leagueId,input.expectedGeneration,leagueId,seasonId).run();
 if(Number(written.meta?.changes??0)!==1)fail("eligibility_context_changed");
 return {leagueId,seasonId,division,franchiseKey:input.franchiseKey,slotKey:input.slotKey,eligibilityEpoch:slot.epoch,effectiveAt:input.effectiveAt,reviewedTmidNumber:input.tmidNumber,...decision};
}
// Stable hourly evaluation timestamp. Not a scheduler or a persisted cache.
export function eligibilityHour(asOf){if(!pos(asOf))fail("invalid_eligibility_time");return Math.floor(asOf/3600)*3600;}
