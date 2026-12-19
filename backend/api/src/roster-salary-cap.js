import {normalizeSalaryCapPolicy} from "./salary-cap-policy.js";
import {salaryToHalfUnits} from "./player-salary.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readWeeklySalarySnapshot} from "./weekly-salary-snapshot.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const nonneg=x=>Number.isSafeInteger(x)&&x>=0;
const fail=x=>{throw Error(x)};
const add=(a,b)=>{const sum=a+b;if(!nonneg(sum))fail("salary_cap_total_out_of_range");return sum;};
const amount=n=>n===null?null:n/2;
// The supported model counts persisted designations, not race appearances,
// capacity relief, or covered slot usage. No inference from clearance status.
export function assessSalaryCap({rule,group,salaries}){
 const unknown=(issues)=>({status:"unknown",issues,charges:[],main:null,substitutes:null});
 if(!rule)return unknown(["salary_cap_policy_unconfigured"]);
 const normalized=normalizeSalaryCapPolicy({divisions:{candidate:rule}},["candidate"]).divisions.candidate;
 if(!group||!Array.isArray(group.players))return unknown(["salary_cap_roster_missing"]);
 if(!Array.isArray(salaries))return unknown(["salary_snapshot_missing"]);
 const ids=new Set(),byId=new Map();
 for(const s of salaries){
  if(!pos(s?.tmidNumber)||!pos(s.salaryRevision)||!nonneg(s.salaryHalfUnits)||byId.has(s.tmidNumber))fail("invalid_salary_cap_evidence");
  byId.set(s.tmidNumber,s);
 }
 const charges=[],issues=[];
 const populations=[["active",group.players,"main"],["substitute",group.substitutePlayers??[],normalized.substituteTreatment==="exempt"?"exempt":normalized.substituteTreatment==="separate_allowance"?"substitutes":"main"],["displaced",group.displacedPlayers??[],normalized.displacedTreatment==="exempt"?"exempt":"main"]];
 for(const [designation,players,bucket] of populations){
  if(!Array.isArray(players))fail("invalid_salary_cap_roster");
  for(const p of players){
   if(!pos(p?.tmidNumber)||ids.has(p.tmidNumber))fail("invalid_salary_cap_roster");
   ids.add(p.tmidNumber);
   const salary=byId.get(p.tmidNumber);
   const units=bucket==="exempt"?0:salary?.salaryHalfUnits??null;
   if(units===null)issues.push("salary_missing:"+p.tmidNumber);
   charges.push({tmidNumber:p.tmidNumber,designation,bucket,salaryRevision:salary?.salaryRevision??null,salaryHalfUnits:salary?.salaryHalfUnits??null,chargedHalfUnits:units});
  }
 }
 function total(bucket,cap){
  const capHalfUnits=salaryToHalfUnits(cap),rows=charges.filter(x=>x.bucket===bucket);
  const known=rows.reduce((n,x)=>add(n,x.chargedHalfUnits??0),0),complete=rows.every(x=>x.chargedHalfUnits!==null);
  const totalHalfUnits=complete?known:null,remainingHalfUnits=complete?capHalfUnits-known:null;
  return {capHalfUnits,cap:amount(capHalfUnits),knownHalfUnits:known,totalHalfUnits,total:amount(totalHalfUnits),remainingHalfUnits,remaining:amount(remainingHalfUnits),status:known>capHalfUnits?"over_cap":complete?"within_cap":"unknown"};
 }
 const main=total("main",normalized.cap);
 const substitutes=normalized.substituteTreatment==="separate_allowance"?total("substitutes",normalized.substituteAllowance):null;
 const statuses=[main.status,...(substitutes?[substitutes.status]:[])];
 return {status:statuses.includes("over_cap")?"over_cap":statuses.includes("unknown")?"unknown":"within_cap",issues,charges:charges.sort((a,b)=>a.tmidNumber-b.tmidNumber),main,substitutes};
}
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export async function readRosterSalaryCap(db,args,{now=Math.floor(Date.now()/1000)}={}){
 const {leagueId,seasonId,calendarRevision,weekKey,division,franchiseKey,asOf}=args;
 if(![leagueId,seasonId,weekKey,division,franchiseKey].every(key)||!pos(calendarRevision)||!pos(asOf)||!pos(now)||asOf>now)fail("invalid_salary_cap_scope");
 const gen=await generation(db,leagueId);
 const [policy,roster,snapshot]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,asOf),getSeasonDivisionRoster(db,leagueId,seasonId,asOf),readWeeklySalarySnapshot(db,args,{limit:1})]);
 const base={schema:"zenith.roster-salary-cap.v1",leagueId,seasonId,calendarRevision,weekKey,division,franchiseKey,asOf,policyRevision:policy?.revision??null,rosterRevision:roster?.revision??null,snapshot:snapshot.snapshot,enforcementAllowed:false};
 const unknown=issue=>({...base,status:"unknown",issues:[issue],charges:[],main:null,substitutes:null});
 if(!snapshot.snapshot)return unknown("salary_snapshot_missing");
 if(asOf<snapshot.snapshot.weekStartsAt||asOf>=snapshot.snapshot.weekEndsAt)return unknown("salary_snapshot_week_mismatch");
 if(!policy?.policy?.divisions?.includes(division)||!roster||roster.policyRevision!==policy.revision)return unknown("salary_cap_roster_context_unconfirmed");
 const rule=policy.policy.salaryCap?.divisions?.[division]??null;
 if(!rule)return unknown("salary_cap_policy_unconfigured");
 const group=roster.roster.groups.find(g=>g.division===division&&g.franchiseKey===franchiseKey);
 if(!group)return unknown("salary_cap_roster_missing");
 const ids=[...group.players,...(group.substitutePlayers??[]),...(group.displacedPlayers??[])].map(p=>p.tmidNumber);
 // One scoped SQL read joins immutable references, never the current salary.
 const rows=(await db.prepare("SELECT e.tmid_number AS tmidNumber,h.revision AS salaryRevision,h.salary_half_units AS salaryHalfUnits FROM weekly_salary_snapshot_entries e JOIN player_salary_history h ON h.league_id=e.league_id AND h.season_id=e.season_id AND h.tmid_number=e.tmid_number AND h.revision=e.salary_revision WHERE e.league_id=? AND e.season_id=? AND e.calendar_revision=? AND e.week_key=? AND e.tmid_number IN(SELECT value FROM json_each(?))").bind(leagueId,seasonId,calendarRevision,weekKey,JSON.stringify(ids)).all()).results??[];
 if(gen!==await generation(db,leagueId))fail("salary_cap_context_changed");
 return {...base,rule,transactionEnforcementConfigured:rule.enforcement==="roster_transactions",...assessSalaryCap({rule,group,salaries:rows})};
}
