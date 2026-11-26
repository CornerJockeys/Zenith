import {readDisplacedEligibility} from "./displaced-eligibility.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readEligibility} from "./competition-eligibility.js";
import {readModerationRestrictions,combineSuspensionState} from "./competition-suspensions.js";
const fail=code=>{throw Error(code)};
const text=v=>typeof v==="string"&&v.trim().length>0;
const pos=v=>Number.isSafeInteger(v)&&v>0;
// A suspension changes effective occupancy, not persisted slot designation.
export function classifyDivisionRoster({policy,roster,division,eligibilityRows=[],moderationRows=[],displacedEligibilityRows=[],reinstatementClearances=[],completedSigningIds=[],asOf}){
 if(!text(division)||!pos(asOf)||!Array.isArray(eligibilityRows)||!Array.isArray(moderationRows))fail("invalid_classified_roster_scope");
 const issues=[],groups=[];
 if(!policy?.policy?.divisions?.includes(division)||!roster||roster.policyRevision!==policy.revision)issues.push("classified_roster_context_unconfirmed");
 const ready=issues.length===0,rule=policy?.policy?.rosterManagement,relief=rule?.suspensionCapacityRelief??null,subCap=rule?.substituteCapacity?.[division]??null;
 const activeCap=policy?.policy?.rosterSize??null;
 for(const g of (roster?.roster?.groups??[]).filter(x=>x.division===division)){
  const active=[],substitutes=[],suspended=[],displaced=[],slots=[],substituteSlots=[],groupIssues=[];
  if(!Array.isArray(g.slots))groupIssues.push("active_slot_identity_unknown");
  const resolve=(p,designation)=>{
   const e=eligibilityRows.find(x=>x.tmidNumber===p.tmidNumber&&x.franchiseKey===g.franchiseKey&&x.slotKey===p.slotKey);
   const m=moderationRows.find(x=>x.tmidNumber===p.tmidNumber);
   // Substitute-specific eligibility is pending. Never borrow covered slot eligibility.
   const eligible=ready&&designation==="active"?e?.eligible??null:null;
   const state=combineSuspensionState({eligibility:eligible,moderationActive:m?.moderationActive??null});
   if(!ready||!m||eligible===null)groupIssues.push("roster_clearance_unconfirmed");
   return {tmidNumber:p.tmidNumber,membershipId:p.membershipId,name:p.name,slotKey:p.slotKey??null,designation,classification:state.suspended?"suspended":designation,eligible,...state,playable:state.suspended?false:null};
  };
  for(const p of g.players??[]){
   const row=resolve(p,"active");
   if(row.suspended)suspended.push(row);else active.push(row);
  }
  const expired=new Set((g.substitutePlayers??[]).filter(p=>pos(p.signing?.expiresAt)&&p.signing.expiresAt<=asOf||completedSigningIds.includes(p.signing?.transactionId)).map(p=>p.membershipId));
  for(const p of g.substitutePlayers??[]){
   if(expired.has(p.membershipId))continue;
   if(rule?.transactions&&!p.signing)groupIssues.push("substitute_signing_unconfirmed");
   const row={...resolve(p,"substitute"),signing:p.signing??null};
   if(row.suspended)suspended.push(row);else substitutes.push(row);
  }
  for(const p of g.displacedPlayers??[]){
   const m=moderationRows.find(x=>x.tmidNumber===p.tmidNumber);
   const e=displacedEligibilityRows.find(x=>x.displacementId===p.displacementId&&x.tmidNumber===p.tmidNumber&&x.franchiseKey===g.franchiseKey);
   const eligible=ready?e?.eligible??null:null;
   const state=combineSuspensionState({eligibility:eligible,moderationActive:m?.moderationActive??null});
   const vacantSlots=ready&&state.competitiveClearance===true?(g.slots??[]).filter(x=>x.membershipId===null).map(x=>x.slotKey):[];
   const checkpoint=reinstatementClearances.find(x=>x.displacement_id===p.displacementId);
   const graceDeadline=checkpoint?.grace_deadline??null;
   displaced.push({...p,designation:"displaced",classification:state.suspended?"suspended":state.competitiveClearance===true?"pending_reinstatement":"pending_clearance",clearedAt:checkpoint?.cleared_at??null,graceDeadline,graceExpired:graceDeadline!==null&&asOf>=graceDeadline,eligible,eligibleThrough:e?.eligibleThrough??null,daysRemaining:e?.daysRemaining??null,reviewEffectiveAt:e?.reviewEffectiveAt??null,...state,vacantSlots,playable:false});
  }
  const designated=[...active,...suspended.filter(x=>x.designation==="active")],subDesignated=[...substitutes,...suspended.filter(x=>x.designation==="substitute")];
  for(const s of g.slots??[]){
   const p=designated.find(x=>x.membershipId===s.membershipId);
   if(s.membershipId!==null&&!p)groupIssues.push("active_slot_occupant_unknown");
   const relieved=ready&&p?.suspended===true&&relief===true;
   if(p?.suspended&&relief===null)groupIssues.push("suspension_capacity_relief_unconfigured");
   slots.push({slotKey:s.slotKey,designatedTmidNumber:p?.tmidNumber??null,occupyingTmidNumber:relieved?null:p?.tmidNumber??null,status:relieved?"suspension_relief":p?.suspended?"suspended_reserved":p?"occupied":s.membershipId===null?"vacant":"unknown",availableForPermanentSigning:false});
  }
  for(const s of g.substituteSlots??[]){
   if(expired.has(s.membershipId)){substituteSlots.push({slotKey:s.slotKey,designatedTmidNumber:null,status:"expired"});continue;}
   const p=subDesignated.find(x=>x.membershipId===s.membershipId);
   if(s.membershipId!==null&&!p)groupIssues.push("substitute_slot_occupant_unknown");
   substituteSlots.push({slotKey:s.slotKey,designatedTmidNumber:p?.tmidNumber??null,status:p?.suspended?"suspended_reserved":p?"occupied":s.membershipId===null?"vacant":"unknown"});
  }
  const relievedCount=suspended.filter(x=>x.designation==="active"&&ready&&relief===true).length;
  const occupied=designated.length-relievedCount;
  if(!Number.isSafeInteger(activeCap)||designated.length>activeCap)groupIssues.push("active_capacity_unconfirmed");
  if(subCap===null)groupIssues.push("substitute_capacity_unconfigured");
  else if(subDesignated.length>subCap||substituteSlots.length>subCap)groupIssues.push("substitute_capacity_exceeded");
  const activeKnown=ready&&Number.isSafeInteger(activeCap)&&designated.length<=activeCap&&Array.isArray(g.slots)&&!groupIssues.includes("suspension_capacity_relief_unconfigured")&&!groupIssues.includes("active_slot_occupant_unknown")&&designated.every(x=>x.suspended||x.competitiveClearance===true);
  groups.push({franchiseKey:g.franchiseKey,active,substitutes,suspended,displaced,slots,substituteSlots,capacity:{activeLimit:activeCap,activeDesignated:designated.length,activeOccupied:occupied,activeAvailable:activeKnown?activeCap-occupied:null,activeRelieved:relievedCount,substituteLimit:subCap,substituteOccupied:subDesignated.length,substituteAvailable:ready&&Number.isSafeInteger(subCap)&&subDesignated.length<=subCap&&substituteSlots.length<=subCap&&!groupIssues.includes("substitute_slot_occupant_unknown")?subCap-subDesignated.length:null},issues:[...new Set(groupIssues)]});
 }
 if(!groups.length)issues.push("classified_roster_missing");
 return {schema:"zenith.classified-roster.v1",division,asOf,policyRevision:policy?.revision??null,rosterRevision:roster?.revision??null,groups,issues:[...new Set([...issues,...groups.flatMap(g=>g.issues)])]};
}
const generation=async(db,leagueId)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(leagueId).first())?.n??0);
export async function readClassifiedDivisionRoster(db,{leagueId,seasonId,division,asOf=Math.floor(Date.now()/1000)}){
 if(![leagueId,seasonId,division].every(text)||!pos(asOf))fail("invalid_classified_roster_scope");
 const before=await generation(db,leagueId);
 const [policy,roster,eligibility]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,asOf),getSeasonDivisionRoster(db,leagueId,seasonId,asOf),readEligibility(db,{leagueId,seasonId,division,asOf})]);
 const ids=[...new Set((roster?.roster?.groups??[]).filter(g=>g.division===division).flatMap(g=>[...(g.players??[]),...(g.substitutePlayers??[]),...(g.displacedPlayers??[])].map(p=>p.tmidNumber)))];
 const moderationRows=[];
 for(let i=0;i<ids.length;i+=80)moderationRows.push(...await readModerationRestrictions(db,{leagueId,tmidNumbers:ids.slice(i,i+80),asOf,activity:"official"}));
 const displacedEligibilityRows=await readDisplacedEligibility(db,{leagueId,seasonId,division,asOf,policy,roster});
 const reinstatementClearances=(await db.prepare("SELECT displacement_id,cleared_at,grace_deadline FROM competition_reinstatement_clearances WHERE league_id=? AND season_id=? AND division=? AND cleared_at<=?").bind(leagueId,seasonId,division,asOf).all()).results??[];
 const completedSigningIds=((await db.prepare("SELECT signing_transaction_id FROM competition_substitute_completions WHERE league_id=? AND season_id=? AND division=? AND effective_at<=?").bind(leagueId,seasonId,division,asOf).all()).results??[]).map(x=>x.signing_transaction_id);
 if(before!==await generation(db,leagueId)||eligibility.rosterRevision!==(roster?.revision??null)||eligibility.policyRevision!==(policy?.revision??null))fail("classified_roster_inputs_changed");
 return {leagueId,seasonId,...classifyDivisionRoster({policy,roster,division,asOf,eligibilityRows:eligibility.rows,moderationRows,displacedEligibilityRows,reinstatementClearances,completedSigningIds})};
}
