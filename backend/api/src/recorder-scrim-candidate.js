import {isFfaPlan,validFfaField,FFA_SCORING_METHOD} from './scrim-format.js';
import {calculateScrimScoringCandidate} from "./scrim-scoring-candidate.js";
import {isObservationOnly} from "./recorder-journal-parser.js";
// Shadow adapter only. Do not manufacture legacy exports or official podiums.
// A complete observed finish is not a trusted finish, and elimination is not DNF.
const n=x=>Number.isSafeInteger(x)&&x>=0;
const pos=x=>n(x)&&x>0;
const field=x=>x==null?{state:"missing",value:null}:{state:"reported",value:x};
const partition=groups=>JSON.stringify(groups.map(g=>[...g].sort((a,b)=>a-b)).sort((a,b)=>a[0]-b[0]));
export function inspectRecorderScrimCandidate(parsed,plan,validity){
 const findings=[],maps=[],selection=[],nativePodiumObservations=[];
 const add=(code,details={})=>findings.push({code,severity:"review",...details});
 const result=(candidate=null)=>({schema:"zenith.recorder-scrim-candidate.v1",status:candidate?.status==="calculated"&&!findings.length?"calculated_observation":"review",findings,selection,candidate,nativePodiumObservations,competitiveCreditAllowed:false,scoringVerified:false});
 if(parsed?.format!=="zenith.recorder-journal.observations.v3"||!isObservationOnly(parsed)||parsed.complete!==true||
 !Array.isArray(parsed.maps)||!Array.isArray(plan?.maps)||!Array.isArray(plan?.participants)||!validity?.scoring){
  add("recorder_scrim_context_unavailable");return result();
 }
 if(parsed.maps.length!==plan.maps.length||parsed.maps.length!==validity.rules?.mapCount||parsed.maps.length<1||parsed.maps.length>32){
  add("recorder_scrim_map_scope_mismatch");return result();
 }
 const ffa=isFfaPlan(plan);
 if(ffa&&(validity.scoring.method!==FFA_SCORING_METHOD||!validFfaField(plan.participants)||validity.rules?.teamSize!==1)){add("recorder_scrim_roster_invalid");return result();}
 const accounts=new Map(plan.participants.map(p=>[p.accountId,p]));
 const ids=new Set(plan.participants.map(p=>p.tmidNumber));
 if(accounts.size!==plan.participants.length||ids.size!==plan.participants.length||ids.size<2||ids.size>64||
 plan.participants.some(p=>typeof p.accountId!=="string"||!p.accountId||!pos(p.tmidNumber)||(!ffa&&!["A","B"].includes(p.side)))||
 !ffa&&plan.participants.filter(p=>p.side==="A").length!==ids.size/2){
  add("recorder_scrim_roster_invalid");return result();
 }
 const sides=partition(["A","B"].map(s=>plan.participants.filter(p=>p.side===s).map(p=>p.tmidNumber)));
 if(parsed.unassociatedFinishes?.length)add("recorder_scrim_unassociated_finish");
 if(parsed.warnings?.some(w=>["capture_stop_not_observed","observation_gap","feed_unavailable","feed_truncated","identity_unavailable","identity_ambiguous","adapter_error","unmatched_finish_update","conflicting_finish_confirmation","round_end_not_observed"].includes(w.code)))add("recorder_scrim_capture_gap");
 let total=0,rows=0;
 for(const [mapIndex,m] of parsed.maps.entries()){
  if(m.uid!==plan.maps[mapIndex].uid)add("recorder_scrim_map_order_mismatch",{mapIndex});
  if(!Array.isArray(m.rounds)||!m.rounds.length){add("recorder_scrim_rounds_missing",{mapIndex});return result();}
  total+=m.rounds.length;
  if(total>512){add("recorder_scrim_limit_exceeded");return result();}
  const rounds=[],choices=[],chain=new Map();let previous=-1,scoringStarted=false;
  for(const [roundIndex,r] of m.rounds.entries()){
   const loc={mapIndex,roundIndex},kind=r.classification?.kind;
   if(!n(r.roundIndex)||r.roundIndex<=previous)add("recorder_scrim_round_order_unconfirmed",loc);
   previous=r.roundIndex;
   if(kind==="warmup_candidate"&&r.classification?.official===false&&!scoringStarted){
    choices.push({roundIndex,kind:"non_scoring"});rounds.push({roundIndex,kind:"unclassified",players:[],issues:[]});continue;
   }
   if(kind!=="scoring_candidate"||r.classification?.official!==false||r.reconstruction?.official!==false){
    add("recorder_scrim_round_classification_unconfirmed",loc);continue;
   }
   scoringStarted=true;
   const observed=r.reconstruction.players??[],seen=new Set(),teams=new Map(),players=[];
   rows+=observed.length;if(rows>8192){add("recorder_scrim_limit_exceeded");return result();}
   for(const p of observed){
    const entry=accounts.get(p.accountId),tmidNumber=entry?.tmidNumber;
    if(!entry||seen.has(tmidNumber)){add("recorder_scrim_identity_unconfirmed",loc);continue;}
    seen.add(tmidNumber);
    if(p.participation!=="observed"||p.outcome!=="finish_observed"||!pos(p.finishTimeMs)||!n(p.teamNumber)||
     !n(p.pointsBefore)||!n(p.roundPoints)||!n(p.cumulativePoints)||p.pointsBefore+p.roundPoints!==p.cumulativePoints||
     p.pointsBefore!==(chain.get(tmidNumber)??0)||p.reasons?.length){
     add("recorder_scrim_player_fact_unconfirmed",{...loc,tmidNumber});continue;
    }
    chain.set(tmidNumber,p.cumulativePoints);
    const group=teams.get(p.teamNumber)??[];group.push(tmidNumber);teams.set(p.teamNumber,group);
    players.push({tmidNumber,roundPoints:field(p.roundPoints),finished:field(true),dnf:field(false),reportedFinishTimeMs:field(p.finishTimeMs)});
   }
   if(seen.size!==ids.size||players.length!==ids.size||observed.length!==ids.size)add("recorder_scrim_field_unconfirmed",loc);
   if(!ffa&&(teams.size!==2||partition([...teams.values()])!==sides))add("recorder_scrim_side_partition_unconfirmed",loc);
   choices.push({roundIndex,kind:"scoring"});rounds.push({roundIndex,kind:"unclassified",players,issues:[]});
  }
  const podiums=m.podiumObservations??[],last=podiums[0],lastRound=m.rounds.at(-1);
  if(podiums.length!==1||!n(last?.sequence)||!n(lastRound?.endSequence)||last.sequence<=lastRound.endSequence||
   (!ffa&&(!Array.isArray(last?.reportedClanScores)||!last.reportedClanScores.length||!last.reportedClanScores.every(n))))add("recorder_scrim_podium_unconfirmed",{mapIndex});
  // Preserve native scoreboard observations separately from the individual-award
  // calculation. Native clan numbering and score semantics are not commissioned.
  if(podiums.length===1)nativePodiumObservations.push({mapIndex,uid:m.uid,
   reportedClanScores:Array.isArray(last.reportedClanScores)?last.reportedClanScores:null,
   reportedWinningClan:n(last.reportedWinningClan)?last.reportedWinningClan:null,
   reportedRoundNumber:n(last.reportedRoundNumber)?last.reportedRoundNumber:null,
   official:false});
  // The shared calculator needs a terminal marker. This is not an official
  // podium or a conversion of its reported clan scores into league scores.
  rounds.push({roundIndex:m.rounds.length,kind:"podium",players:[],issues:[]});
  maps.push({mapIndex,uid:m.uid,rounds});selection.push({mapIndex,rounds:choices});
 }
 if(findings.length)return result();
 const evidence={schema:"zenith.scrim-round-evidence.v1",status:"observed",maps,findings:[],competitiveCreditAllowed:false};
 try{return result(calculateScrimScoringCandidate(evidence,validity,selection,plan));}
 catch(error){if(!["scrim_round_selection_unavailable","invalid_scrim_round_selection","invalid_scrim_scoring_policy","scrim_scoring_policy_required"].includes(error?.message))throw error;add(error.message);return result();}
}
