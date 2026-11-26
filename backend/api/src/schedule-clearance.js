import {readClassifiedDivisionRoster} from "./classified-division-roster.js";
import {readEligibility} from "./competition-eligibility.js";
export async function readScheduleClearanceWarnings(db,leagueId,match,asOf,teams){
 const unknown={asOf,status:"unknown",players:[]};
 if(!Number.isSafeInteger(asOf)||asOf<=0||!match.division||!Array.isArray(teams)||!teams.length)return unknown;
 try{
  const [view,eligibility]=await Promise.all([readClassifiedDivisionRoster(db,{leagueId,seasonId:match.season_id,division:match.division,asOf}),readEligibility(db,{leagueId,seasonId:match.season_id,division:match.division,asOf})]);
  if(view.policyRevision!==eligibility.policyRevision||view.rosterRevision!==eligibility.rosterRevision||!eligibility.coverageComplete||!view.policyRevision||!view.rosterRevision||teams.some(t=>!view.groups.some(g=>g.franchiseKey===t)))return unknown;
  const players=[];
  for(const g of view.groups.filter(x=>teams.includes(x.franchiseKey))){
   for(const p of [...g.active,...g.suspended.filter(x=>x.designation==="active")]){
    const e=eligibility.rows.find(x=>x.tmidNumber===p.tmidNumber&&x.franchiseKey===g.franchiseKey&&x.slotKey===p.slotKey);
    const status=p.moderationSuspended?"moderation_suspended":p.eligibilitySuspended?"ineligible":p.competitiveClearance!==true?"clearance_unknown":e?.warning?"eligibility_expiring":null;
    if(status)players.push({tmidNumber:p.tmidNumber,name:p.name,slotKey:p.slotKey,status,eligibleThrough:e?.eligibleThrough??null});
   }
  }
  return {asOf,status:"reviewed",players};
 }catch{return unknown;}
}
