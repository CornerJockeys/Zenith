import {assignmentCoversScope} from "./franchise-access.js";
import {readCompetitionProjection,readHourlyEligibility} from "./competition-projections.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const yes=x=>typeof x==="boolean"?x:null;
const date=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)?x:null;
const fail=x=>{throw Error(x)};
const stages=["regular","playoffs","event"];
// Do not treat an unscoped legacy captain as leadership for every division.
// Scope fields are supplied by the scheduling branch when commissioned.
export function statisticsRosterScope(access,{seasonId,division,scope}){
 if(!pos(access?.actorTmidNumber)||!["self","team"].includes(scope))fail("invalid_statistics_scope");
 const actor=access.actorTmidNumber;
 const staff=(access.staffAssignments??[]).some(a=>["ops","operations"].includes(String(a.department).toLowerCase())&&["lead","head"].includes(a.position)&&(a.scopeType==="league"||a.scopeType==="division"&&a.scopeKey===division));
 const allowed=(access.franchiseAssignments??[]).filter(a=>key(a.franchiseKey)&&assignmentCoversScope(a,a.franchiseKey,seasonId,division));
 const broad=access.isAdmin===true||staff;
 const all=scope==="team"&&broad;
 const teams=new Set(scope==="team"?allowed.map(a=>a.franchiseKey):[]);
 return {actor,all,teams,teamAvailable:broad||allowed.length>0,visible:(franchise,tmid)=>scope==="self"?tmid===actor:all||teams.has(franchise)};
}
const context=(v,s,schema)=>v?.schema===schema&&v.leagueId===s.leagueId&&v.seasonId===s.seasonId&&v.division===s.division;
export function projectStatisticsEligibility(s,access,eligibility,usage){
 const auth=statisticsRosterScope(access,s);
 if(s.scope==="team"&&!auth.teamAvailable)fail("statistics_team_access_required");
 const e=eligibility.data,u=usage.data?.usage;
 if(eligibility.status==="ready"&&(!context(e,s,"zenith.eligibility.v1")||!Array.isArray(e.rows)))fail("statistics_projection_invalid");
 if(usage.status==="ready"&&(!context(u,s,"zenith.usage-ledger.v1")||u.stage!==s.stage||!Array.isArray(u.slots)||!Array.isArray(u.players)))fail("statistics_projection_invalid");
 const er=eligibility.status==="ready"?e.rows.filter(r=>pos(r.tmidNumber)&&key(r.franchiseKey)&&auth.visible(r.franchiseKey,r.tmidNumber)).map(r=>({tmidNumber:r.tmidNumber,franchiseKey:r.franchiseKey,eligible:yes(r.eligible),eligibleThrough:date(r.eligibleThrough),daysRemaining:Number.isSafeInteger(r.daysRemaining)?r.daysRemaining:null,warning:r.warning===true})):[];
 const slots=usage.status==="ready"?u.slots.filter(r=>key(r.franchiseKey)&&key(r.slotKey)&&(r.tmidNumber===null||pos(r.tmidNumber))&&auth.visible(r.franchiseKey,r.tmidNumber)).map(r=>({franchiseKey:r.franchiseKey,slotKey:r.slotKey,tmidNumber:r.tmidNumber,observedCurrentEpochCharges:count(r.observedCurrentEpochCharges),observedLifetimeCharges:count(r.observedLifetimeCharges),remaining:u.complete===true?count(r.remaining):null,usageAllowed:u.complete===true?yes(r.usageAllowed):null})):[];
 const ids=new Set(s.scope==="self"?[auth.actor]:slots.filter(r=>r.tmidNumber!==null).map(r=>r.tmidNumber));
 const personal=usage.status==="ready"?u.players.filter(r=>ids.has(r.tmidNumber)).map(r=>({tmidNumber:r.tmidNumber,playedMatches:count(r.playedMatches),ncpCharges:count(r.ncpCharges)})):[];
 if(er.length>200||slots.length>200||personal.length>200)fail("statistics_scope_unavailable");
 return {schema:"zenith.statistics-eligibility.v1",seasonId:s.seasonId,division:s.division,stage:s.stage,scope:s.scope,teamAvailable:auth.teamAvailable,
 eligibility:{status:eligibility.status,asOf:eligibility.status==="ready"?eligibility.asOf:null,complete:eligibility.status==="ready"&&e.complete===true,rows:er},
 usage:{status:usage.status,asOf:usage.status==="ready"?usage.asOf:null,complete:usage.status==="ready"&&u.complete===true,limit:usage.status==="ready"?count(u.limit):null,slots,personal}};
}
export async function readStatisticsEligibility(db,s,access,{policy=getSeasonCompetitionPolicy,eligibility=readHourlyEligibility,projection=readCompetitionProjection,now=Math.floor(Date.now()/1000)}={}){
 if(![s.leagueId,s.seasonId,s.division].every(key)||!stages.includes(s.stage)||!["self","team"].includes(s.scope))fail("invalid_statistics_scope");
 const auth=statisticsRosterScope(access,s);
 if(s.scope==="team"&&!auth.teamAvailable)fail("statistics_team_access_required");
 const season=await db.prepare("SELECT status FROM seasons WHERE league_id=? AND season_id=? AND status IN('registration','active','closed','archived')").bind(s.leagueId,s.seasonId).first();
 if(!season||!(await policy(db,s.leagueId,s.seasonId,now))?.policy?.divisions?.includes(s.division))fail("statistics_scope_unavailable");
 const [e,u]=await Promise.all([season.status==="active"?eligibility(db,{...s,now}):{status:"not_current",data:null},projection(db,s)]);
 const out=projectStatisticsEligibility(s,access,e,u);
 const ids=[...new Set([...out.eligibility.rows,...out.usage.slots,...out.usage.personal].map(r=>r.tmidNumber).filter(pos))];
 const names=ids.length?(await db.prepare("SELECT tmid_number,tm_name FROM player_records WHERE league_id=? AND tmid_number IN(SELECT value FROM json_each(?))").bind(s.leagueId,JSON.stringify(ids)).all()).results??[]:[];
 const byId=new Map(names.map(r=>[r.tmid_number,String(r.tm_name??"")]));
 for(const r of [...out.eligibility.rows,...out.usage.slots,...out.usage.personal])r.displayName=r.tmidNumber===null?null:byId.get(r.tmidNumber)||"TM"+r.tmidNumber;
 return out;
}
