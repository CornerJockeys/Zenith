import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readCompetitionProjection} from "./competition-projections.js";
import {readScrimStatistics} from "./scrim-statistics.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const num=x=>typeof x==="number"&&Number.isFinite(x)&&x>=0?x:null;
const fail=x=>{throw Error(x)};
const stages=["regular","playoffs","event"],windows=["7d","30d","season"];
const MAX=500;
export function canScoutDivision(access,seasonId,division){
 if(!pos(access?.actorTmidNumber)||!key(seasonId)||!key(division))return false;
 if(access.isAdmin===true)return true;
 if((access.franchiseAssignments??[]).some(x=>key(x.franchiseKey)&&(["gm","agm"].includes(x.position)||x.position==="captain"&&x.captainSeasonId===seasonId&&x.captainDivision===division)))return true;
 // Do not infer league-wide permission from an unrelated staff or scoped assignment.
 return (access.staffAssignments??[]).some(x=>["ops","operations"].includes(String(x.department).toLowerCase())&&["lead","head"].includes(x.position)&&(x.scopeType==="league"||x.scopeType==="division"&&x.scopeKey===division));
}
function rosterIndex(roster,policy){
 const index=new Map();
 if(!roster||roster.policyRevision!==policy.revision||!Array.isArray(roster.roster?.groups))return {confirmed:false,index};
 for(const g of roster.roster.groups){
  if(!policy.policy.divisions.includes(g.division)||!key(g.franchiseKey)||!Array.isArray(g.players))fail("statistics_projection_invalid");
  for(const p of [...g.players,...(g.substitutePlayers??[]),...(g.displacedPlayers??[])]){
   if(!pos(p.tmidNumber)||typeof p.membershipId!=="string"||index.has(p.tmidNumber))fail("statistics_projection_invalid");
   index.set(p.tmidNumber,{division:g.division,franchiseKey:g.franchiseKey,membershipId:p.membershipId});
  }
 }
 return {confirmed:true,index};
}
const matchKeys=["matchesObserved","mapOccurrencesObserved","scoringRoundsObserved","reportedPoints","reportedPointsPerAppearance","reportedFinishFraction","reportedDnfs"];
const scrimKeys=["scrims","maps","points","pointsPerRound","finishFraction","winFraction","dnfs"];
const pick=(r,keys)=>r?Object.fromEntries(keys.map(k=>[k,num(r[k])])):null;
const byId=(rows,field)=>{
 if(!Array.isArray(rows)||rows.length>MAX)fail("statistics_projection_invalid");
 const out=new Map();for(const r of rows){if(!pos(r?.[field])||out.has(r[field]))fail("statistics_projection_invalid");out.set(r[field],r);}return out;
};
export function projectScoutingBoard(s,registrants,policy,roster,match,scrim){
 const base={schema:"zenith.statistics-scouting.v1",seasonId:s.seasonId,division:s.division,stage:s.stage,window:s.window,players:[],competitiveCreditAllowed:false};
 if(registrants.length>MAX)return {...base,status:"scope_too_large"};
 const r=rosterIndex(roster,policy);
 const m=match.data?.statistics;
 if(match.status==="ready"&&(m?.schema!=="zenith.competition-statistics.v1"||m.leagueId!==s.leagueId||m.seasonId!==s.seasonId||m.division!==s.division||m.stage!==s.stage))fail("statistics_projection_invalid");
 if(scrim.schema!=="zenith.scrim-statistics.v1"||scrim.seasonId!==s.seasonId||scrim.window!==s.window||scrim.policy!=="competitive"||scrim.divisionClassification!=="not_recorded"||scrim.competitiveCreditAllowed!==false)fail("statistics_projection_invalid");
 const matches=byId(match.status==="ready"?m.players:[],"key"),scrims=byId(scrim.status==="ready"?scrim.players:[],"tmidNumber");
 const seen=new Set(),players=[];
 for(const p of registrants){
  if(!pos(p.tmid_number)||seen.has(p.tmid_number))fail("statistics_projection_invalid");seen.add(p.tmid_number);
  const recorded=r.index.get(p.tmid_number);
  const signed=p.membership_id!==null;
  const agrees=signed&&recorded&&recorded.membershipId===p.membership_id&&recorded.franchiseKey===p.franchise_key;
  const classification=!signed&&recorded||signed&&recorded&&!agrees?"unconfirmed":signed?"signed":"unsigned";
  const division=agrees?recorded.division:null;
  if(division!==null&&division!==s.division)continue;
  players.push({tmidNumber:p.tmid_number,displayName:String(p.tm_name??"")||"TM"+p.tmid_number,rosterStatus:classification,division,franchiseKey:classification==="signed"&&key(p.franchise_key)?p.franchise_key:null,
   match:pick(matches.get(p.tmid_number),matchKeys),scrim:pick(scrims.get(p.tmid_number),scrimKeys)});
 }
 return {...base,status:"ready",rosterClassificationConfirmed:r.confirmed,match:{status:match.status,asOf:match.status==="ready"?match.asOf:null,coverageComplete:match.status==="ready"&&m.sourceCoverageComplete===true},scrim:{status:scrim.status,asOf:scrim.asOf,coverageComplete:scrim.status==="ready",divisionClassification:"not_recorded"},players};
}
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export async function readStatisticsScouting(db,s,access,{policy=getSeasonCompetitionPolicy,roster=getSeasonDivisionRoster,projection=readCompetitionProjection,scrims=readScrimStatistics,now=Math.floor(Date.now()/1000)}={}){
 if(![s.leagueId,s.seasonId,s.division].every(key)||!stages.includes(s.stage)||!windows.includes(s.window))fail("invalid_statistics_scope");
 if(!canScoutDivision(access,s.seasonId,s.division))fail("statistics_scouting_access_required");
 const season=await db.prepare("SELECT status FROM seasons WHERE league_id=? AND season_id=? AND status IN('registration','active')").bind(s.leagueId,s.seasonId).first();
 if(!season)fail("statistics_scope_unavailable");
 const before=await generation(db,s.leagueId),p=await policy(db,s.leagueId,s.seasonId,now);
 if(!p?.policy?.divisions?.includes(s.division))fail("statistics_scope_unavailable");
 const [r,match,scrim,registrations]=await Promise.all([
  roster(db,s.leagueId,s.seasonId,now),projection(db,s),
  scrims(db,{leagueId:s.leagueId,seasonId:s.seasonId,policy:"competitive",window:s.window},{now}),
  db.prepare(`SELECT p.tmid_number,p.tm_name,m.membership_id,m.franchise_key FROM season_registrations a
 JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number
 LEFT JOIN season_roster_memberships m ON m.league_id=a.league_id AND m.season_id=a.season_id AND m.tmid_number=a.tmid_number
 AND m.status='active' AND m.joined_at<=? AND (m.left_at IS NULL OR m.left_at>?)
 WHERE a.league_id=? AND a.season_id=? AND a.status='active' AND p.membership_status='active'
 ORDER BY p.tmid_number LIMIT 501`).bind(now,now,s.leagueId,s.seasonId).all()
 ]);
 const out=projectScoutingBoard(s,registrations.results??[],p,r,match,scrim);
 if(before!==await generation(db,s.leagueId))return {...out,status:"stale",players:[]};
 if(match.status==="ready"){
  const latest=await projection(db,s);
  if(latest.status!=="ready"||latest.jobId!==match.jobId||latest.generation!==match.generation||latest.throughEventId!==match.throughEventId)return {...out,status:"stale",players:[]};
 }
 return out;
}
