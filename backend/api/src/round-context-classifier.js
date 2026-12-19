// Contextual classification is advisory until Competition Tool feed semantics are validated.
// These candidates must never be treated as official scoring or warmup classifications.
const nonnegative=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>nonnegative(v)&&v>0;
const key=p=>JSON.stringify([p.identityKey,p.raceStartTime,p.spawnIndex]);
const result=(kind,reasons,scoreEvidence=[])=>({kind,reasons,scoreEvidence,official:false});

export function classifyObservedRound(round){
 if(round.interrupted===true)return result("interrupted",["interrupted_boundary"]);
 if(round.partialStart!==false||round.endSequence==null||
  !["ui_end_round","ui_podium"].includes(round.boundary))
  return result("unresolved",["complete_round_boundary_required"]);
 if(round.observationIssues?.length)return result("unresolved",["observation_gap_or_identity_issue"]);
 const observations=round.classificationContext??[];
 const race=observations.filter(o=>o.source==="mlfeed_race_and_teams_counters");
 const team=observations.filter(o=>o.source==="mlfeed_teams_mm_v1");
 if(!race.length||!team.length)return result("unresolved",["round_context_missing"]);
 if(observations.some(o=>typeof o.warmupSignal!=="boolean"||!nonnegative(o.startNewRace)||!nonnegative(o.roundNumber)))
  return result("unresolved",["round_context_incomplete"]);
 const signals=new Set(observations.map(o=>o.warmupSignal));
 const counters=new Set(observations.map(o=>JSON.stringify([o.startNewRace,o.roundNumber])));
 const clocks=new Set(race.map(o=>o.rulesStartTimeMs));
 if(signals.size!==1||counters.size!==1||clocks.size!==1)
  return result("unresolved",["conflicting_round_context"]);
 const warmup=observations[0].warmupSignal;
 const attempts=round.players??[], finishes=round.finishes??[];
 const counts=new Map(), finishCounts=new Map(), byAttempt=new Map();
 for(const p of attempts){counts.set(p.identityKey,(counts.get(p.identityKey)??0)+1);byAttempt.set(key(p),p);}
 for(const f of finishes)finishCounts.set(f.identityKey,(finishCounts.get(f.identityKey)??0)+1);
 const scores=[];
 let conflictingScore=false;
 for(const f of finishes){
  if(f.explicitFinish!==true||f.roundAssociation!=="observed_attempt"||
   f.sequence<round.startSequence||f.sequence>round.endSequence||
   counts.get(f.identityKey)!==1||finishCounts.get(f.identityKey)!==1)continue;
  const p=byAttempt.get(key(f)),before=p?.firstObservation;
  if(!before||before.sequence>=f.sequence||!nonnegative(before.reportedTotalPoints)||
   !nonnegative(f.reportedTotalPoints)||!nonnegative(f.reportedRoundPoints)||
   !nonnegative(before.teamNumber)||before.teamNumber!==f.teamNumber)continue;
  const delta=f.reportedTotalPoints-before.reportedTotalPoints;
  if(delta<0||delta>0&&delta!==f.reportedRoundPoints){conflictingScore=true;continue;}
  if(positive(f.reportedRoundPoints)&&delta===f.reportedRoundPoints)
   scores.push({identityKey:f.identityKey,finishEvidenceId:f.finishEvidenceId,before:before.reportedTotalPoints,
    after:f.reportedTotalPoints,award:f.reportedRoundPoints});
 }
 if(conflictingScore)return result("unresolved",["conflicting_score_progression"],scores);
 if(warmup){
  // An apparent score award contradicts the warmup signal, even if its propagation is unknown.
  if(scores.length||finishes.some(f=>positive(f.reportedRoundPoints)))
   return result("unresolved",["warmup_score_conflict"],scores);
  return result("warmup_candidate",["consistent_contextual_warmup_signal"]);
 }
 if(!positive(race[0].rulesStartTimeMs))return result("unresolved",["rules_clock_unavailable"],scores);
 if(!scores.length)return result("unresolved",["score_progression_unconfirmed"]);
 return result("scoring_candidate",["consistent_nonwarmup_context","associated_finish_score_progression"],scores);
}

// Legacy exports often record cumulative points BEFORE applying this round's awards.
// This shadow audit checks the next same-map row/podium, never the next map.
// It does not change legacy v2 parser output or confer publication authority.
function legacyPlayers(round){
 if(!Array.isArray(round?.players)||!round.players.length)return null;
 const players=new Map();
 for(const p of round.players){
  const id=typeof p?.name==="string"?p.name.trim():null;
  if(!id||players.has(id)||!nonnegative(p.points)||!nonnegative(p.roundPoints))return null;
  players.set(id,p);
 }
 return players;
}
export function auditLegacyRoundContext(input){
 if(!Array.isArray(input?.maps))throw new TypeError("invalid_match_export");
 return input.maps.map((map,mapIndex)=>{
  if(!Array.isArray(map?.rounds))throw new TypeError("invalid_map_rounds");
  let precedingScoring=false;
  const rows=map.rounds.map((round,roundIndex)=>{
   const out=(kind,reasons)=>({roundIndex,kind,reasons,official:false});
   if(round?.isOnPodium===true)return out("podium_observation",["reported_podium"]);
   const current=legacyPlayers(round),next=legacyPlayers(map.rounds[roundIndex+1]);
   if(!current||!next||current.size!==next.size||
    [...current].some(([id,p])=>!next.has(id)||p.team!==next.get(id).team))
    return out("unresolved",["adjacent_score_evidence_missing_or_ambiguous"]);
   if([...current].some(([id,p])=>next.get(id).points!==p.points+p.roundPoints))
    return out("unresolved",["adjacent_score_progression_mismatch"]);
   if([...current.values()].some(p=>positive(p.roundPoints))){
    precedingScoring=true;return out("scoring_candidate",["awards_reflected_in_next_observation"]);
   }
   if(!precedingScoring&&[...current.values()].every(p=>p.points===0))
    return out("opening_zero_award_candidate",["no_awards_or_accumulated_points"]);
   return out("unresolved",["zero_awards_do_not_establish_warmup"]);
  });
  return {mapIndex,uid:map.uid??null,rounds:rows};
 });
}
