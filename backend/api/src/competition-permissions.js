import {readUsageLedger,validateRecordedUsage} from "./competition-usage.js";
import {readEligibility} from "./competition-eligibility.js";
import {normalizePlayoffPolicy} from "./playoff-policy.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
const positive=v=>Number.isSafeInteger(v)&&v>0;
export function calculatePlayoffQualification({players,allocations,policy,complete}){
 const counts=new Map(),seen=new Set();let covered=complete===true;
 for(const v of allocations){
  if(!positive(v.eventId)||seen.has(v.eventId)){covered=false;continue;}seen.add(v.eventId);
  if(v.allocation?.kind!=="played")continue;
  const ids=v.allocation.players?.map(p=>p.tmidNumber);
  if(!Array.isArray(ids)||ids.some(n=>!positive(n))||new Set(ids).size!==ids.length){covered=false;continue;}
  for(const person of v.allocation.players){
   if(v.allocation.schema==="zenith.covered-slot-allocation.v1"){
    if(!positive(v.allocation.mapCount)||!Array.isArray(person.mapIndices)||!person.mapIndices.length||new Set(person.mapIndices).size!==person.mapIndices.length||person.mapIndices.some(i=>!Number.isSafeInteger(i)||i<0||i>=v.allocation.mapCount)){covered=false;continue;}
    if(person.mapIndices.length!==v.allocation.mapCount){if(!policy?.partialParticipation){covered=false;continue;}if(policy.partialParticipation==="full_match")continue;}
   }
   counts.set(person.tmidNumber,(counts.get(person.tmidNumber)??0)+1);
  }
 }
 const rule=normalizePlayoffPolicy(policy);
 return players.map(p=>({tmidNumber:p.tmid_number,playedMatches:counts.get(p.tmid_number)??0,qualified:covered&&rule?(counts.get(p.tmid_number)??0)>=rule.minimumPlayedMatches:null}));
}
// A reviewed participation allocation is the only match-count source. Do not
// infer playoff games from slot charges, podiums, raw recordings or inherited dates.
export async function readPlayoffQualification(db,{leagueId,match,competition}){
 const rule=competition.policy?.policy.playoffs,players=competition.players;
 if(!rule||!rule.playoffStages.includes(match.stage))return {applicable:false,rows:[],complete:!!rule};
 const args=[leagueId,match.season_id,match.division,rule.qualifyingStage,match.scheduled_start_at];
 const feed=(await db.prepare("SELECT e.*,v.policy_revision,v.roster_revision,v.allocation_json,v.lineup_revision,l.lineup_json,l.recorded_at AS lineup_recorded_at,(SELECT count(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id) AS sources,EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id) AS correction_held FROM league_competition_events e LEFT JOIN effective_competition_usage_reviews v ON v.event_id=e.event_id LEFT JOIN competition_match_lineups l ON l.league_id=e.league_id AND l.match_id=e.match_id AND l.revision=v.lineup_revision WHERE e.league_id=? AND (e.season_id=? OR e.season_id IS NULL) AND (e.fixture_division=? OR e.fixture_division IS NULL) AND (e.stage=? OR e.stage IS NULL) AND (e.scheduled_start_at<? OR e.scheduled_start_at IS NULL) ORDER BY e.event_id LIMIT 201").bind(...args).all()).results??[];
 let complete=feed.length<=200;
 const allocations=[];
 for(const e of feed){
  if(e.correction_held){complete=false;continue;}
  if(e.source_kind==="ncp"&&e.scope_origin==="at_source"&&e.sources===1)continue;
  if(e.source_kind!=="publication"||e.scope_origin!=="at_source"||e.sources!==1||!e.allocation_json){complete=false;continue;}
  const p=await getSeasonCompetitionPolicy(db,leagueId,e.season_id,e.scheduled_start_at),r=await getSeasonDivisionRoster(db,leagueId,e.season_id,e.scheduled_start_at);
  try{
   if(p?.revision!==e.policy_revision||r?.revision!==e.roster_revision)throw Error("stale");
   const saved=JSON.parse(e.allocation_json),allocation=validateRecordedUsage({matchId:e.match_id,sourceKind:"publication",scope:{origin:e.scope_origin,seasonId:e.season_id,fixtureDivision:e.fixture_division,stage:e.stage,roundKey:e.round_key,scheduleVersion:e.schedule_version,scheduledStartAt:e.scheduled_start_at,homeTeamKey:e.home_team_key,awayTeamKey:e.away_team_key}},p,r,{allocation:saved,lineup:e.lineup_json?{revision:e.lineup_revision,lineup:JSON.parse(e.lineup_json),recordedAt:e.lineup_recorded_at}:null});
   allocations.push({eventId:e.event_id,allocation});
  }catch{complete=false;}
 }
 // An unplayed or not yet published qualifying fixture cannot be silently treated as zero.
 const pending=await db.prepare("SELECT 1 AS pending FROM matches m WHERE m.league_id=? AND m.season_id=? AND m.division=? AND m.stage=? AND m.status<>'cancelled' AND (m.scheduled_start_at IS NULL OR m.scheduled_start_at<?) AND NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id) LIMIT 1").bind(...args).first();
 if(pending)complete=false;
 const rows=calculatePlayoffQualification({players,allocations,policy:rule,complete});
 return {applicable:true,complete:complete&&rows.every(x=>x.qualified!==null),rows};
}
const combine=(staff,calculated)=>staff===false||calculated===false?false:staff===true&&calculated===true?true:null;
// Positive authorization still requires reviewed individual permission until
// personal restrictions (suspensions) have their own authoritative producer.
export async function resolveCalculatedMatchPermissions(db,leagueId,match,competition){
 const p=competition.policy?.policy;
 if(!competition.scoped||!p||competition.issues.length||!positive(match.scheduled_start_at))return null;
 const eligibilityEnabled=p.verification?.enforceEligibility===true,usageEnabled=p.verification?.enforceUsage===true;
 const playoffEnabled=!!p.playoffs?.playoffStages.includes(match.stage);
 if(!eligibilityEnabled&&!usageEnabled&&!playoffEnabled)return null;
 const args={leagueId,seasonId:match.season_id,division:match.division,asOf:match.scheduled_start_at};
 const [eligibility,usage,playoff]=await Promise.all([
  eligibilityEnabled?readEligibility(db,args):null,
  usageEnabled?readUsageLedger(db,{...args,stage:match.stage,beforeEventsAt:match.scheduled_start_at}):null,
  playoffEnabled?readPlayoffQualification(db,{leagueId,match,competition}):null
 ]);
 const pending=usageEnabled?await db.prepare("SELECT 1 AS pending FROM matches m WHERE m.league_id=? AND m.season_id=? AND m.division=? AND m.stage=? AND m.match_id<>? AND m.status<>'cancelled' AND (m.scheduled_start_at IS NULL OR m.scheduled_start_at<=?) AND (m.home_team_key IN (?,?) OR m.away_team_key IN (?,?)) AND NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id AND e.scheduled_start_at<?) LIMIT 1").bind(leagueId,match.season_id,match.division,match.stage,match.match_id,match.scheduled_start_at,match.home_team_key,match.away_team_key,match.home_team_key,match.away_team_key,match.scheduled_start_at).first():null;
 const rows=competition.players.map(r=>{
  const e=eligibility?.rows.find(x=>x.tmidNumber===r.tmid_number&&x.franchiseKey===r.franchise_key&&x.slotKey===r.slot_key);
  const u=usage?.slots.find(x=>x.tmidNumber===r.tmid_number&&x.franchiseKey===r.franchise_key&&x.slotKey===r.slot_key);
  const q=playoff?.rows.find(x=>x.tmidNumber===r.tmid_number);
  return {tmidNumber:r.tmid_number,eligible:eligibilityEnabled?e?.eligible??null:null,usageAllowed:usageEnabled&&!pending?u?.usageAllowed??null:null,playoffQualified:playoffEnabled?q?.qualified??null:null};
 }).sort((a,b)=>a.tmidNumber-b.tmidNumber);
 return {schema:"zenith.calculated-permissions.v1",eligibilityEnabled,usageEnabled,playoffEnabled,rows};
}
export function combineCalculatedPermissions(staff,calculated,tmidNumber){
 const row=calculated?.rows.find(r=>r.tmidNumber===tmidNumber);
 let eligible=staff?.eligible??null,usageAllowed=staff?.usageAllowed??null;
 if(calculated?.eligibilityEnabled)eligible=combine(eligible,row?.eligible??null);
 if(calculated?.playoffEnabled)eligible=combine(eligible,row?.playoffQualified??null);
 if(calculated?.usageEnabled)usageAllowed=combine(usageAllowed,row?.usageAllowed??null);
 return {eligible,usageAllowed};
}
