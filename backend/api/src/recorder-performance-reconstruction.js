// Review-only reconstruction. An observed outcome is not an official competitive result.
const n=v=>Number.isSafeInteger(v)&&v>=0;
const pos=v=>n(v)&&v>0;
const str=v=>typeof v==="string"&&v.length>0;
const attempt=p=>JSON.stringify([p.identityKey,p.raceStartTime,p.spawnIndex]);
const nullable=v=>n(v)?v:null;
const same=(a,b)=>!str(a)||!str(b)||a===b;
const array=v=>Array.isArray(v)?v:null;
const ident=p=>str(p.identityKey)&&n(p.raceStartTime)&&n(p.spawnIndex);
function collect(round){
 const groups=new Map(),aliases=new Map(),collisions=new Set();
 for(const p of [...(round.players??[]),...(round.finishes??[])]){
  if(!str(p.identityKey))continue;
  for(const [type,value] of [["account",p.accountId],["login",p.login]]){
   if(!str(value))continue;
   const k=type+":"+value,old=aliases.get(k);
   if(old&&old!==p.identityKey){collisions.add(old);collisions.add(p.identityKey);}
   else aliases.set(k,p.identityKey);
  }
  if(!groups.has(p.identityKey))groups.set(p.identityKey,{attempts:[],finishes:[]});
 }
 for(const p of round.players??[])if(groups.has(p.identityKey))groups.get(p.identityKey).attempts.push(p);
 for(const p of round.finishes??[])if(groups.has(p.identityKey))groups.get(p.identityKey).finishes.push(p);
 return {groups,collisions};
}
function reconstructPlayer(identityKey,g,round,collision){
 const p=g.attempts[0],f=g.finishes[0],before=p?.firstObservation,last=p?.lastObservation;
 const row={identityKey,accountId:p?.accountId??f?.accountId??null,login:p?.login??f?.login??null,
  name:p?.name??f?.name??null,attemptCount:g.attempts.length,finishObservationCount:g.finishes.length,
  participation:g.attempts.length?"observed":"unconfirmed",outcome:"unknown",finishTimeMs:null,
  observedFinishPosition:null,observedFinishPositionTied:null,teamNumber:null,pointsBefore:null,
  roundPoints:null,cumulativePoints:null,checkpointTimes:null,respawnRequests:null,respawnTimesMs:null,
  reportedEliminated:last?.reportedEliminated??null,finishEvidenceId:null,reasons:[]};
 const fail=reason=>{row.reasons.push(reason);return row;};
 if(collision)return fail("identity_alias_collision");
 if(g.attempts.length!==1||!ident(p))return fail("single_observed_attempt_required");
 if(!before||!n(before.sequence)||before.sequence<round.startSequence||
  (round.endSequence!=null&&before.sequence>round.endSequence))return fail("attempt_boundary_unknown");
 row.teamNumber=nullable(before.teamNumber);
 if(n(last?.teamNumber)&&last.teamNumber!==row.teamNumber)return fail("team_changed_in_attempt");
 if(!g.finishes.length){
  // An eliminated signal might be a timeout, Cup elimination, or stale feed state.
  if(last?.reportedEliminated===true)row.outcome="elimination_observed";
  return fail("terminal_outcome_unconfirmed");
 }
 if(g.finishes.length!==1||!ident(f)||attempt(p)!==attempt(f)||
  f.roundAssociation!=="observed_attempt"||!same(p.accountId,f.accountId)||!same(p.login,f.login))
  return fail("ambiguous_finish_association");
 if(f.explicitFinish!==true||!pos(f.finishTimeMs)||!n(f.sequence)||f.sequence<=before.sequence||
  (round.endSequence!=null&&f.sequence>round.endSequence))
  return fail("explicit_current_run_finish_required");
 if(row.teamNumber===null||f.teamNumber!==row.teamNumber)return fail("finish_team_unconfirmed");
 if(last?.reportedEliminated===true&&last.sequence>=f.sequence)return fail("conflicting_terminal_signals");
 if(last?.reportedFinished===true&&last.sequence>=f.sequence&&pos(last.reportedFinishTimeMs)&&last.reportedFinishTimeMs!==f.finishTimeMs)
  return fail("conflicting_finish_times");
 row.outcome="finish_observed";row.finishTimeMs=f.finishTimeMs;row.finishEvidenceId=f.finishEvidenceId;
 row.checkpointTimes=array(f.checkpointTimes);
 row.respawnRequests=nullable(f.respawnRequests);
 // A later respawn sample cannot silently replace a finish-time count.
 const respawn=p.respawnObservation;
 if(row.respawnRequests!==null&&row.respawnRequests===respawn?.respawnRequests&&respawn.sequence<=f.sequence)
  row.respawnTimesMs=array(respawn.respawnTimesMs);
 else if(row.respawnRequests===0)row.respawnTimesMs=[];
 else if(row.respawnRequests!==null&&row.respawnRequests===last?.respawnRequests&&last.sequence<=f.sequence)
  row.respawnTimesMs=array(last.respawnTimesMs);
 if(n(before.reportedTotalPoints)&&n(f.reportedRoundPoints)&&n(f.reportedTotalPoints)&&
  f.reportedTotalPoints-before.reportedTotalPoints===f.reportedRoundPoints){
  row.pointsBefore=before.reportedTotalPoints;row.roundPoints=f.reportedRoundPoints;row.cumulativePoints=f.reportedTotalPoints;
 }else row.reasons.push("award_progression_unconfirmed");
 return row;
}
export function reconstructObservedRound(round){
 const {groups,collisions}=collect(round);
 const players=[...groups].map(([id,g])=>reconstructPlayer(id,g,round,collisions.has(id)));
 // Relative order of observed finishes only. Unknown participants may have finished ahead of them.
 const finishers=players.filter(p=>p.outcome==="finish_observed").sort((a,b)=>a.finishTimeMs-b.finishTimeMs);
 const times=new Map();
 for(const p of finishers)times.set(p.finishTimeMs,(times.get(p.finishTimeMs)??0)+1);
 for(let i=0;i<finishers.length;){
  const count=times.get(finishers[i].finishTimeMs);
  for(let j=i;j<i+count;j++){finishers[j].observedFinishPosition=i+1;finishers[j].observedFinishPositionTied=count>1;}
  i+=count;
 }
 return {official:false,classification:round.classification?.kind??"unresolved",
  observedParticipantCount:players.filter(p=>p.participation==="observed").length,
  observedFinishCount:finishers.length,unknownOutcomeCount:players.length-finishers.length,
  fieldComplete:null,players};
}
export function reconstructObservedMap(map){
 const totals=new Map(),findings=[];
 const rounds=(map.rounds??[]).filter(r=>r.classification?.kind==="scoring_candidate");
 for(const r of rounds){
  for(const p of r.reconstruction?.players??[]){
   if(p.participation!=="observed")continue;
   const s=totals.get(p.identityKey)??{identityKey:p.identityKey,accountId:p.accountId,login:p.login,
    name:p.name,observedRounds:0,observedFinishes:0,unknownOutcomes:0,knownAwardRounds:0,observedAwardSum:0,
    lastObservedTotal:null,scoreContinuity:"unconfirmed"};
   s.observedRounds++;
   if(p.outcome==="finish_observed")s.observedFinishes++;else s.unknownOutcomes++;
   if(!same(s.accountId,p.accountId)||!same(s.login,p.login)){
    s.scoreContinuity="conflict";findings.push({code:"map_identity_changed",identityKey:p.identityKey,roundIndex:r.roundIndex});
   }
   if(n(p.roundPoints)&&n(p.pointsBefore)&&n(p.cumulativePoints)){
    if(s.lastObservedTotal!==null&&s.lastObservedTotal!==p.pointsBefore){
     s.scoreContinuity="conflict";findings.push({code:"map_score_progression_gap",identityKey:p.identityKey,roundIndex:r.roundIndex});
    }
    s.knownAwardRounds++;s.observedAwardSum+=p.roundPoints;s.lastObservedTotal=p.cumulativePoints;
   }else s.lastObservedTotal=null;
   totals.set(p.identityKey,s);
  }
 }
 for(const s of totals.values())if(s.scoreContinuity!=="conflict"&&s.knownAwardRounds===s.observedRounds&&s.observedRounds===rounds.length)
  s.scoreContinuity="consistent_observed_rounds";
 // Keep reported podium separate; we do not know the mode's final team-score semantics.
 const podiums=map.podiumObservations??[],last=podiums.at(-1);
 return {official:false,scoringCandidateCount:rounds.length,players:[...totals.values()],findings,
  reportedPodium:podiums.length===1?{sequence:last.sequence,reportedClanScores:last.reportedClanScores,
   reportedWinningClan:last.reportedWinningClan,reportedRoundNumber:last.reportedRoundNumber}:null,
  podiumStatus:podiums.length===1?"reported_only":podiums.length?"ambiguous":"missing",
  finalTeamScores:null,winningTeam:null};
}

// Rule-specific diagnostic only. No client input authorizes Cup rules: callers supply locked rules.
export function auditObservedCupMap(map,{expectedParticipants,cup}={}){
 const issues=[],reports=[],winners=new Set(),totals=new Map(),field=new Set();
 const threshold=cup?.finalistThreshold,required=cup?.winnersRequired,timeout=cup?.finishTimeout;
 const distribution=typeof cup?.pointsDistribution==="string"&&/^\d+(,\d+)+$/.test(cup.pointsDistribution)
  ?cup.pointsDistribution.split(",").map(Number):[];
 if(!pos(expectedParticipants)||!pos(threshold)||!pos(required)||required>expectedParticipants||!n(timeout)||
  !distribution.length||distribution.some(x=>!n(x)))
  return {official:false,findings:[{code:"cup_rules_unknown"}],rounds:[],winnerCandidates:[]};
 let chain=true;
 for(const r of map.rounds??[]){
  const kind=r.classification?.kind;
  if(kind==="warmup_candidate"&&!reports.length&&chain)continue;
  if(kind!=="scoring_candidate"){
   issues.push({code:"cup_round_classification_unresolved",roundIndex:r.roundIndex});chain=false;continue;
  }
  const players=r.reconstruction?.players??[];
  if(!chain||players.length!==expectedParticipants||new Set(players.map(p=>p.identityKey)).size!==expectedParticipants||
   players.some(p=>p.participation!=="observed"||p.outcome!=="finish_observed"||!pos(p.finishTimeMs)||
    !n(p.roundPoints)||!n(p.pointsBefore)||!n(p.cumulativePoints)||p.pointsBefore+p.roundPoints!==p.cumulativePoints)){
   issues.push({code:"cup_complete_field_unconfirmed",roundIndex:r.roundIndex});chain=false;continue;
  }
  if(!reports.length)for(const p of players)field.add(p.identityKey);
  if(players.some(p=>!field.has(p.identityKey)||p.pointsBefore!==(totals.get(p.identityKey)??0))){
   issues.push({code:"cup_score_chain_unconfirmed",roundIndex:r.roundIndex});chain=false;continue;
  }
  const ordered=[...players].sort((a,b)=>a.finishTimeMs-b.finishTimeMs);
  if(ordered[0].finishTimeMs===ordered[1]?.finishTimeMs){
   issues.push({code:"cup_first_place_tied",roundIndex:r.roundIndex});chain=false;continue;
  }
  // We cannot establish point distribution for finalists/eliminated players until mode semantics are validated.
  const available=[...distribution];let awardsValid=true;
  for(const p of players.filter(p=>p.roundPoints>0)){
   const i=available.indexOf(p.roundPoints);if(i<0){awardsValid=false;break;}available.splice(i,1);
  }
  if(!awardsValid){issues.push({code:"cup_awards_unconfirmed",roundIndex:r.roundIndex});chain=false;continue;}
  if(winners.size>=required){issues.push({code:"cup_round_after_candidate_completion",roundIndex:r.roundIndex});chain=false;continue;}
  const winner=ordered[0],finalists=players.filter(p=>p.pointsBefore>=threshold).map(p=>p.identityKey);
  if(winner.pointsBefore>=threshold)winners.add(winner.identityKey);
  for(const p of players)totals.set(p.identityKey,p.cumulativePoints);
  reports.push({roundIndex:r.roundIndex,finalistCandidatesBeforeRound:finalists,firstPlaceCandidate:winner.identityKey,
   winnerCandidates:[...winners]});
 }
 if(!chain||winners.size<required)issues.push({code:"cup_completion_unconfirmed"});
 return {official:false,findings:issues,rounds:reports,winnerCandidates:[...winners],
  requiredWinnerCountObserved:chain&&winners.size>=required,finishTimeoutValidated:false};
}
