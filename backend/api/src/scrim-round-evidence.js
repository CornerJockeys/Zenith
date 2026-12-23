import {isFfaPlan} from "./scrim-format.js";
import {buildParticipantResolver} from "./match-evidence-identity.js";
// Scoring observations, not a scoring policy. Never coerce absent fields to
// zero, infer a warmup from finish count, or interpret bestTime as this run.
const MAX_ROUNDS=512,MAX_ROWS=8192;
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const integer=x=>Number.isSafeInteger(x);
const bool=x=>typeof x==="boolean";
const token=x=>integer(x)||typeof x==="string"&&x.length>0&&x.length<=120&&x.trim()===x;
const ints=x=>Array.isArray(x)&&x.length<=128&&x.every(integer);
function field(x,k,check){
 if(!own(x,k)||x[k]===null)return {state:"missing",value:null};
 return check(x[k])?{state:"reported",value:x[k]}:{state:"invalid",value:null};
}
const partition=groups=>JSON.stringify(groups.map(g=>[...g].sort((a,b)=>a-b)).sort((a,b)=>a[0]-b[0]));
const compact=f=>f.state==="reported"?f.value:null;
export function buildRawScrimRoundEvidence(raw,plan){
 const empty=(code)=>({schema:"zenith.scrim-round-evidence.v1",status:"unavailable",maps:[],findings:[{code,severity:"block"}],competitiveCreditAllowed:false});
 if(!object(raw)||raw.source==="zenith-recorder"||!Array.isArray(raw.maps)||!Array.isArray(plan?.maps)||!Array.isArray(plan?.participants)||!plan.participants.length)return empty("scrim_raw_scoring_format_unavailable");
 if(raw.maps.length!==plan.maps.length||raw.maps.length>32)return empty("scrim_raw_scoring_map_scope_mismatch");
 let totalRounds=0,totalRows=0;
 for(const m of raw.maps){
  if(!object(m)||!Array.isArray(m.rounds)||!m.rounds.length)return empty("scrim_raw_rounds_unavailable");
  totalRounds+=m.rounds.length;
  if(totalRounds>MAX_ROUNDS)return empty("scrim_raw_scoring_limit_exceeded");
  for(const r of m.rounds){
   if(!object(r)||!Array.isArray(r.players))return empty("scrim_raw_round_field_unavailable");
   totalRows+=r.players.length;
   if(r.players.length>128||totalRows>MAX_ROWS)return empty("scrim_raw_scoring_limit_exceeded");
  }
 }
 const resolve=buildParticipantResolver(plan.participants,{strict:true});
 const expected=plan.participants.map(p=>p.tmidNumber).sort((a,b)=>a-b);
 const ffa=isFfaPlan(plan);
 const sides=partition(["A","B"].map(s=>plan.participants.filter(p=>p.side===s).map(p=>p.tmidNumber)));
 const findings=[];
 const add=(code,severity,location)=>findings.push({code,severity,...location});
 const maps=raw.maps.map((m,mapIndex)=>{
  if(m.uid!==plan.maps[mapIndex].uid)add("scrim_raw_scoring_map_order_mismatch","block",{mapIndex});
  const podiumIndices=m.rounds.flatMap((r,i)=>r.isOnPodium===true?[i]:[]);
  if(podiumIndices.length!==1||podiumIndices[0]!==m.rounds.length-1)add("scrim_raw_podium_unconfirmed","review",{mapIndex});
  const podium=podiumIndices.length===1?m.rounds[podiumIndices[0]].players.filter(object):[];
  const rounds=m.rounds.map((r,roundIndex)=>{
   const loc={mapIndex,roundIndex},issues=[];
   const issue=(code,details={})=>issues.push({code,...details});
   const marker=field(r,"isOnPodium",bool);
   // Non-podium is not equivalent to scoring: actual classification is
   // intentionally left for an approved contextual policy or reviewed source.
   const kind=marker.state!=="reported"?"unknown":marker.value?"podium":"unclassified";
   const seen=new Set(),teams=new Map();
   const players=r.players.map((p,playerIndex)=>{
    if(!object(p)){issue("scrim_raw_player_invalid",{playerIndex});return {tmidNumber:null,identity:"invalid"};}
    const {entry,code}=resolve(p,kind==="podium"?[]:podium);
    const id=entry?.tmidNumber??null;
    if(id===null)issue(code??"scrim_raw_player_identity_unconfirmed",{playerIndex});
    else if(seen.has(id))issue("scrim_raw_player_duplicate",{tmidNumber:id});
    else seen.add(id);
    const team=field(p,"team",token),finished=field(p,"finished",bool),dnf=field(p,"dnf",bool);
    if(id!==null&&team.state==="reported"){
     const t=String(team.value),g=teams.get(t)??[];g.push(id);teams.set(t,g);
    }
    if(finished.value===true&&dnf.value===true)issue("scrim_raw_finish_flags_conflict",{tmidNumber:id});
    // Missing and invalid numeric values are intentionally distinct from zero.
    // Signed bestTime includes possible exporter sentinels; never use it as a
    // current-run finish time without a supported evidence contract.
    return {tmidNumber:id,identity:id===null?"unconfirmed":"resolved",team,finished,dnf,roundPoints:field(p,"roundPoints",integer),cumulativePoints:field(p,"points",integer),reportedBestTime:field(p,"bestTime",integer),reportedFinishTimeMs:field(p,"finishTimeMs",x=>integer(x)&&x>0),...(ffa?{reportedUnfinishedTimeMs:field(p,"unfinishedTimeMs",x=>integer(x)&&x>0)}:{}),reportedPlacement:field(p,"placement",x=>integer(x)&&x>=1&&x<=64),checkpointTimes:field(p,"cpTimes",ints),respawnCount:field(p,"nbRespawns",integer)};
   });
   const fieldComplete=JSON.stringify([...seen].sort((a,b)=>a-b))===JSON.stringify(expected)&&players.length===expected.length&&players.every(p=>p.identity==="resolved")&&!issues.some(x=>x.code==="scrim_raw_player_duplicate");
   const sidePartitionConfirmed=ffa?null:fieldComplete&&teams.size===2&&partition([...teams.values()])===sides;
   if(!fieldComplete)issue("scrim_raw_field_unconfirmed");
   if(!ffa&&!sidePartitionConfirmed)issue("scrim_raw_side_partition_unconfirmed");
   if(kind==="unknown")issue("scrim_raw_round_marker_unconfirmed");
   return {roundIndex,kind,roundNumber:field(r,"roundNumber",integer),reportedWinningTeam:field(r,"roundWinningTeam",token),reportedTeamScores:field(r,"teamScores",ints),reportedPointsLimit:field(r,"pointsLimit",integer),reportedPointsRepartition:field(r,"pointsRepartition",ints),rulesStart:field(r,"rulesStart",integer),rulesNow:field(r,"rulesNow",integer),rulesEnd:field(r,"rulesEnd",integer),endTime:field(r,"endTime",integer),players,fieldComplete,sidePartitionConfirmed,issues};
  });
  return {mapIndex,uid:m.uid??null,rounds};
 });
 return {schema:"zenith.scrim-round-evidence.v1",status:findings.length?"review":"observed",maps,findings,competitiveCreditAllowed:false};
}
// Admin-facing bounded summaries. The full per-player facts remain
// reproducible from the integrity-checked immutable raw object.
export function summarizeRawScrimRoundEvidence(evidence){
 return {schema:evidence.schema,status:evidence.status,findings:evidence.findings,competitiveCreditAllowed:false,maps:evidence.maps.map(m=>({mapIndex:m.mapIndex,uid:m.uid,rounds:m.rounds.map(r=>({
  roundIndex:r.roundIndex,kind:r.kind,roundNumber:compact(r.roundNumber),reportedWinningTeam:r.reportedWinningTeam,reportedTeamScores:r.reportedTeamScores,
  fieldComplete:r.fieldComplete,sidePartitionConfirmed:r.sidePartitionConfirmed,observedPlayers:r.players.length,
  reportedFinishes:r.players.filter(p=>p.finished?.value===true).length,reportedDnfs:r.players.filter(p=>p.dnf?.value===true).length,
  unknownFinishFlags:r.players.filter(p=>p.finished?.state!=="reported"||p.dnf?.state!=="reported").length,
  unknownRoundPoints:r.players.filter(p=>p.roundPoints?.state!=="reported").length,
  issueCodes:[...new Set(r.issues.map(x=>x.code))]
 }))}))};
}
// Future reviewed classifications must account for every non-podium raw
// round, even a full-field warmup or an all-DNF round. This helper validates
// the selection, not the authority or correctness of the classification.
// It does not select a winner or grant any kind of competitive credit.
export function selectReviewedScrimRounds(evidence,validity,selection){
 const fail=code=>{throw Error(code)};
 if(evidence?.schema!=="zenith.scrim-round-evidence.v1"||evidence.status!=="observed"||evidence.findings.length||
 !Number.isSafeInteger(validity?.rules?.minScoringRoundsPerMap)||validity.rules.minScoringRoundsPerMap<1||
 evidence.maps.length!==validity.rules.mapCount||!Array.isArray(selection)||selection.length!==evidence.maps.length)fail("scrim_round_selection_unavailable");
 const findings=[],maps=[];
 for(const [mapIndex,m] of evidence.maps.entries()){
  const entry=selection[mapIndex],nonPodium=m.rounds.filter(r=>r.kind!=="podium");
  if(entry?.mapIndex!==mapIndex||!Array.isArray(entry.rounds)||entry.rounds.length!==nonPodium.length)fail("invalid_scrim_round_selection");
  const selected=[];
  for(const [i,r] of nonPodium.entries()){
   const choice=entry.rounds[i];
   if(r.kind!=="unclassified"||choice?.roundIndex!==r.roundIndex||!["scoring","non_scoring"].includes(choice.kind))fail("invalid_scrim_round_selection");
   if(choice.kind==="non_scoring")continue;
   selected.push(r);
   for(const issue of r.issues)findings.push({...issue,mapIndex,roundIndex:r.roundIndex,severity:"review"});
  }
  if(selected.length<validity.rules.minScoringRoundsPerMap)findings.push({code:"scrim_selected_minimum_rounds_unconfirmed",severity:"review",mapIndex,observed:selected.length,required:validity.rules.minScoringRoundsPerMap});
  const podium=m.rounds.find(r=>r.kind==="podium");
  for(const issue of podium.issues)findings.push({...issue,mapIndex,roundIndex:podium.roundIndex,severity:"review"});
  maps.push({mapIndex,uid:m.uid,selectedRoundIndices:selected.map(r=>r.roundIndex),rounds:selected,podium});
 }
 return {schema:"zenith.scrim-selected-round-evidence.v1",status:findings.length?"review":"selection_matches_structure",findings,maps,competitiveCreditAllowed:false,scoringVerified:false};
}
