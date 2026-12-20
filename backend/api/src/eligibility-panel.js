import {assignmentCoversScope} from './franchise-access.js';
import {readCompetitionControlRoster} from "./competition-controls.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
// The only commissioned authority contract remains the reviewed window.
// An uncommissioned candidate never produces a mutation or match clearance.
export function eligibilityDecisionBoundary(source,previewStatus){
 return {officialSource:source==="reviewed_window"?"reviewed_window":null,scrimSourceCommissioned:false,automaticDecisionAllowed:false,previewStatus:previewStatus??"unconfigured",blockers:["scrim_authoritative_source_uncommissioned","scrim_eligibility_decision_policy_unapproved"]};
}
const rowKeys=["active","substitutes","suspended","displaced"];
// Always project a narrow DTO; never expose underlying policy/roster JSON, staff
// notes, private Elo, or transaction metadata through the player-facing panel.
export function projectEligibilityPanelRows(groups,access,scope,seasonId=null,division=null){
 if(!pos(access?.actorTmidNumber)||!["player","team"].includes(scope))throw Error("invalid_eligibility_panel_scope");
 return groups.flatMap(g=>{
  const whole=scope==="team"&&(access.isAdmin===true||(access.franchiseAssignments??[]).some(a=>assignmentCoversScope(a,g.franchiseKey,seasonId,division)));
  const players=rowKeys.flatMap(k=>(g[k]??[]).filter(x=>whole||x.tmidNumber===access.actorTmidNumber).map(x=>{
   const p=x.scrimEligibilityPreview;
   return {tmidNumber:x.tmidNumber,name:x.name,designation:x.designation,classification:x.classification,eligible:x.eligible??null,competitiveClearance:x.competitiveClearance??null,eligibleThrough:x.eligibleThrough??null,daysRemaining:x.daysRemaining??null,warning:x.warning===true,
    candidate:p?{status:p.pointsPreview.status,reviewStatus:p.reviewStatus,pendingScrims:p.pendingScrims,activePoints:p.pointsPreview.activePoints??null,qualifyingScrims:p.pointsPreview.qualifyingScrims??null,requiredPoints:p.pointsPreview.requiredPoints??null,pointsNeeded:p.pointsPreview.pointsNeeded??null,eligibleThrough:p.pointsPreview.eligibleThrough??null,daysRemaining:p.pointsPreview.daysRemaining??null,warning:p.pointsPreview.warning===true,nextExpiration:p.pointsPreview.nextExpiration??null}:null};
  }));
  return players.length?[{franchiseKey:g.franchiseKey,players}]:[];
 });
}
export async function readEligibilityPanel(db,{leagueId,seasonId,division=null,scope,access,asOf=Math.floor(Date.now()/1000)}){
 if(![leagueId,seasonId].every(key)||division!==null&&!key(division)||!pos(access?.actorTmidNumber)||!["player","team"].includes(scope)||!pos(asOf))throw Error("invalid_eligibility_panel_scope");
 const before=await generation(db,leagueId),policy=await getSeasonCompetitionPolicy(db,leagueId,seasonId,asOf);
 const divisions=policy?.policy?.divisions??[];
 const base={schema:"zenith.eligibility-panel.v1",seasonId,asOf,divisions,division,scope};
 if(division!==null&&!divisions.includes(division))throw Error("invalid_eligibility_panel_scope");
 if(division===null){
  if(before!==await generation(db,leagueId))throw Error("eligibility_panel_context_changed");
  return {...base,status:divisions.length?"select_division":"unconfigured",groups:[]};
 }
 const filteredAccess=scope==="player"?{...access,isAdmin:false,franchiseAssignments:[]}:access;
 const roster=await readCompetitionControlRoster(db,{leagueId,seasonId,division,access:filteredAccess,asOf});
 if(roster.generation!==before||roster.policyRevision!==policy.revision)throw Error("eligibility_panel_context_changed");
 const groups=projectEligibilityPanelRows(roster.groups,filteredAccess,scope,seasonId,division);
 const ids=[...new Set(groups.flatMap(g=>g.players.map(x=>x.tmidNumber)))];
 // Bound the authorized payload, do not silently return a partial roster.
 if(ids.length>200)throw Error("eligibility_panel_limit");
 const salaries=ids.length?(await db.prepare("SELECT tmid_number,salary_half_units FROM (SELECT tmid_number,salary_half_units,ROW_NUMBER() OVER(PARTITION BY tmid_number ORDER BY revision DESC) AS rn FROM player_salary_history WHERE league_id=? AND season_id=? AND effective_at<=? AND recorded_at<=? AND tmid_number IN(SELECT value FROM json_each(?))) WHERE rn=1").bind(leagueId,seasonId,asOf,asOf,JSON.stringify(ids)).all()).results??[]:[];
 const byId=new Map(salaries.map(x=>[x.tmid_number,x.salary_half_units/2]));
 if(before!==await generation(db,leagueId))throw Error("eligibility_panel_context_changed");
 return {...base,status:roster.rosterRevision===null?"roster_unconfirmed":groups.length?"ready":"no_visible_roster",policyRevision:roster.policyRevision,rosterRevision:roster.rosterRevision,decision:eligibilityDecisionBoundary(roster.officialEligibilitySource,roster.scrimPreviewStatus),groups:groups.map(g=>({...g,players:g.players.map(x=>({...x,salary:byId.get(x.tmidNumber)??null}))}))};
}
