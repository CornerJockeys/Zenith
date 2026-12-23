import {reconstructObservedRound,reconstructObservedMap} from "./recorder-performance-reconstruction.js";
import {classifyObservedRound} from "./round-context-classifier.js";
// Recorder v1 is observational, not an official scoring export.
// Keep the immutable source journal in R2 and derive a review-only view.
export const RECORDER_OBSERVATION_FORMAT="zenith.recorder-journal.observations.v3";
export const isObservationOnly=p=>p?.format===RECORDER_OBSERVATION_FORMAT||p?.format==="zenith.recorder-journal.observations.v1"||p?.format==="zenith.recorder-journal.observations.v2"||p?.publicationReady===false;
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const string=v=>typeof v==="string"&&v.length?v:null;
const integer=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const positive=v=>integer(v)>0?v:null;
const bool=v=>typeof v==="boolean"?v:null;
const numbers=v=>Array.isArray(v)?v.map(integer):null;
const pick=(d,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(d,k)).map(k=>[k,d[k]]));
const attemptKey=d=>string(d.identityKey)&&integer(d.raceStartTime)!==null&&integer(d.spawnIndex)!==null
 ?JSON.stringify([d.identityKey,d.raceStartTime,d.spawnIndex]):null;
const invalid=()=>{throw new TypeError("invalid_recorder_journal")};

export function parseRecorderJournal(input){
 if(!object(input)||input.source!=="zenith-recorder")invalid();
 if(input.schemaVersion!==1)throw new TypeError("unsupported_recorder_journal_version");
 if(!string(input.sessionId)||!string(input.recordingId)||typeof input.complete!=="boolean"||
 !Array.isArray(input.events)||input.eventCount!==input.events.length||!input.events.length)invalid();
 const maps=[],rounds=new Map(),finishes=new Map(),unassociatedFinishes=[],warnings=new Set(["recorder_observation_only"]);
 const counts=Object.create(null),spectatorObservations=new Map(),roomIdentityObservations=[];
 let current=null,active=null,session=null,roomContext=null,stopped=false;
 if(!input.complete)warnings.add("recording_not_finalized");
 function newMap(uid){
  current={mapIndex:maps.length,uid,name:null,expectedParticipants:null,expectedParticipantsSource:"unknown",rounds:[],
   participants:[],spectators:[],finalPodium:[],finalTeamScores:null,podiumObservations:[]};
  maps.push(current);
 }
 function getRound(d){const r=rounds.get(d.roundIndex);return r&&r.mapUid===d.mapUid?r:null;}
 function observeWarmup(r,d){
  if(!r||typeof d.warmupSignal!=="boolean")return;
  r.warmupSignals.add(d.warmupSignal);
  r.warmupObservation=r.warmupSignals.size===1?d.warmupSignal:"conflict";
  if(r.warmupObservation==="conflict")warnings.add("conflicting_warmup_signals");
 }
 for(let i=0;i<input.events.length;i++){
  const e=input.events[i];
  if(!object(e)||e.sequence!==i||!string(e.kind)||!object(e.data)||
   !(typeof e.capturedAtMs==="string"&&/^\d+$/.test(e.capturedAtMs)||integer(e.capturedAtMs)!==null))invalid();
  const d=e.data;counts[e.kind]=(counts[e.kind]??0)+1;
  if((i===0&&e.kind!=="session_open")||stopped)invalid();
  if(e.kind==="session_open"){
   if(i!==0)invalid();
   session=pick(d,["observedRoomId","expectedRoomId","roomIdentifierType","expectedRoomSource","roomComparison","captureAdapter"]);
  }else if(e.kind==="room_context"){
   roomContext=pick(d,["sessionType","requestedSessionId","backendContextAvailable","observedServerLogin","expectedRoomName","observedRoomName","manualRoomNumber","roomNameComparison","roomNameComparisonSource"]);
  }else if(e.kind==="room_identity_observation"){
   // Client-observed metadata is diagnostic only. The raw journal remains the
   // complete archive, and neither club ID nor room name proves room membership.
   if(["native_server_info","native_server_info_and_club_probe"].includes(d.source)&&string(d.serverLogin)&&roomIdentityObservations.length<64){
    roomIdentityObservations.push({sequence:i,serverLogin:d.serverLogin,serverName:string(d.serverName),
     clubId:d.source==="native_server_info_and_club_probe"?positive(d.clubId):null,stableRoomId:null,source:d.source,official:false});
   }
  }else if(e.kind==="map_observed"){
   if(!string(d.mapUid)||active)invalid();newMap(d.mapUid);
  }else if(e.kind==="round_begin"){
   if(!string(d.mapUid)||integer(d.roundIndex)===null||rounds.has(d.roundIndex)||active)invalid();
   if(!current||current.uid!==d.mapUid)newMap(d.mapUid);
   const r={roundIndex:d.roundIndex,mapUid:d.mapUid,kind:"unclassified",partialStart:bool(d.partialStart),
    startSequence:i,endSequence:null,boundary:null,interrupted:null,officialScoring:null,warmupObservation:null,
    warmupSignals:new Set(),attempts:new Map(),finishes:[],rosterObservation:null,reportedTeamContext:null,reportedFinishOrder:null,
    classificationSignals:new Map(),observationIssues:new Set()};
   current.rounds.push(r);rounds.set(d.roundIndex,r);active=r;observeWarmup(r,d);
  }else if(e.kind==="round_end"||e.kind==="round_interrupted"){
   const r=getRound(d);if(!r||active!==r)invalid();
   r.endSequence=i;r.boundary=string(d.boundary);r.interrupted=e.kind==="round_interrupted"||d.interrupted===true;
   if(r.interrupted)r.kind="interrupted";active=null;
  }else if(e.kind==="player_observation"){
   const r=getRound(d),key=attemptKey(d);if(!r||!key)continue;
   const old=r.attempts.get(key);
   // Positive racing activity must belong to this attempt; never infer identity from display name.
   if(!old&&!(r===active&&d.roundActive===true&&d.playerIsRacing===true&&d.reportedFinished===false&&
    d.reportedEliminated===false&&d.participantEvidence==="race_activity_observed_in_segment"))continue;
   const row=old??{identityKey:d.identityKey,raceStartTime:d.raceStartTime,spawnIndex:d.spawnIndex,
    accountId:null,login:null,name:null,checkpointObservations:[],respawnObservation:null,firstObservation:null,lastObservation:null};
   row.accountId=string(d.accountId)??row.accountId;row.login=string(d.login)??row.login;row.name=string(d.displayName)??row.name;
   row.lastObservation={sequence:i,teamNumber:integer(d.teamNumber),checkpointTimes:numbers(d.checkpointTimes),
    checkpointTimesTruncated:bool(d.checkpointTimesTruncated),reportedFinished:bool(d.reportedFinished),
    reportedEliminated:bool(d.reportedEliminated),reportedFinishTimeMs:positive(d.reportedFinishTimeMs),
    reportedRoundPoints:integer(d.roundPoints),reportedTotalPoints:integer(d.totalPoints),
    respawnRequests:integer(d.respawnRequests),respawnTimesMs:numbers(d.respawnTimesMs)};
   if(!row.firstObservation)row.firstObservation=row.lastObservation;
   r.attempts.set(key,row);
  }else if(e.kind==="elimination_observation"){
   const r=getRound(d),row=r?.attempts.get(attemptKey(d));
   if(row&&d.source==="mlfeed_elimination_signal"&&d.reportedEliminated===true&&!row.eliminationObservation){
    row.eliminationObservation={sequence:i,reportedEliminated:true,reportedFinished:bool(d.reportedFinished),
     reportedRoundPoints:integer(d.roundPoints),reportedTotalPoints:integer(d.totalPoints),dnf:null,
     source:d.source,official:false};
   }
  }else if(e.kind==="checkpoint_observation"||e.kind==="respawn_observation"){
   const r=getRound(d),row=r?.attempts.get(attemptKey(d));if(!row)continue;
   if(e.kind==="checkpoint_observation"){
    const time=integer(d.checkpointTimeMs),count=integer(d.checkpointCount);if(time===null||count===null)continue;
    const speed=typeof d.speedKph==="number"&&Number.isFinite(d.speedKph)&&d.speedKph>=0?d.speedKph:null;
    row.checkpointObservations.push({sequence:i,checkpointCount:count,checkpointTimeMs:time,speedKph:speed,
     speedSource:string(d.source),speedEstimated:bool(d.speedEstimated),serverAuthoritative:null,
     sampleRaceTimeOffsetMs:Number.isSafeInteger(d.sampleRaceTimeOffsetMs)?d.sampleRaceTimeOffsetMs:null});
   }else row.respawnObservation={sequence:i,respawnRequests:integer(d.respawnRequests),
    lastRespawnCheckpoint:integer(d.lastRespawnCheckpoint),lastRespawnRaceTimeMs:integer(d.lastRespawnRaceTimeMs),
    respawnTimesMs:numbers(d.respawnTimesMs),respawnsByCheckpoint:numbers(d.respawnsByCheckpoint),
    respawnLossByCheckpointMs:numbers(d.respawnLossByCheckpointMs)};
  }else if(e.kind==="finish_observation"){
   const id=string(d.finishEvidenceId),time=positive(d.finishTimeMs);
   if(id!==String(i)||!string(d.identityKey)||time===null||finishes.has(id))invalid();
   const r=getRound(d),associated=!!r&&!!attemptKey(d)&&d.attemptObservedInRound===true&&d.roundAssociation==="observed_attempt";
   const row={sequence:i,finishEvidenceId:id,identityKey:d.identityKey,accountId:string(d.accountId),
    login:string(d.login),name:string(d.displayName),raceStartTime:integer(d.raceStartTime),spawnIndex:integer(d.spawnIndex),
    finishTimeMs:time,source:string(d.source),explicitFinish:d.explicitFinish===true&&d.source==="mlfeed_explicit_finish",
    roundAssociation:associated?"observed_attempt":"uncertain",finishPosition:null,checkpointTimes:numbers(d.checkpointTimes),
    respawnRequests:integer(d.respawnRequests),reportedRoundPoints:integer(d.roundPoints),reportedTotalPoints:integer(d.totalPoints),
    teamNumber:integer(d.teamNumber),confirmationSequence:null,scoreObservationSequence:null};
   finishes.set(id,row);
   if(associated)r.finishes.push(row);else{unassociatedFinishes.push(row);warnings.add("unassociated_finish_observation");}
  }else if(e.kind==="finish_confirmation"||e.kind==="finish_score_observation"){
   const row=finishes.get(d.finishEvidenceId);
   if(!row||row.identityKey!==d.identityKey){warnings.add("unmatched_finish_update");continue;}
   if(e.kind==="finish_confirmation"){
    if(d.finishTimeMs!==row.finishTimeMs||d.source!=="mlfeed_explicit_finish"){warnings.add("conflicting_finish_confirmation");continue;}
    row.explicitFinish=true;row.confirmationSequence=i;
   }else if(d.source==="mlfeed_score_observed_after_finish"){
    row.reportedRoundPoints=integer(d.roundPoints);row.reportedTotalPoints=integer(d.totalPoints);
    row.teamNumber=integer(d.teamNumber);row.scoreObservationSequence=i;
   }
  }else if(e.kind==="race_context_observation"||e.kind==="team_context_observation"||e.kind==="finish_order_observation"){
   const r=getRound(d);
   if(d.source!=="mlfeed_race_clock_only")observeWarmup(r,d);
   // Race-only clocks are diagnostic, without a mode/counter/warmup observation.
   if(r&&d.source==="mlfeed_race_clock_only"&&e.kind==="race_context_observation"){
    r.raceClockObservations??=[];
    if(r.raceClockObservations.length<64)r.raceClockObservations.push({sequence:i,
     rulesStartTimeMs:Number.isSafeInteger(d.rulesStartTimeMs)?d.rulesStartTimeMs:null,
     rulesEndTimeMs:Number.isSafeInteger(d.rulesEndTimeMs)?d.rulesEndTimeMs:null,
     roundActive:r===active&&d.roundActive===true,official:false});
   }
   // Do not use context from after a round closes to classify that round.
   if(r&&r===active&&d.roundActive===true&&
      (e.kind==="race_context_observation"&&d.source==="mlfeed_race_and_teams_counters"||
       e.kind==="team_context_observation"&&d.source==="mlfeed_teams_mm_v1")){
    const observation={source:d.source,warmupSignal:bool(d.warmupSignal),startNewRace:integer(d.startNewRace),
     roundNumber:integer(d.roundNumber),rulesStartTimeMs:Number.isSafeInteger(d.rulesStartTimeMs)?d.rulesStartTimeMs:null};
    const signature=JSON.stringify(observation);
    if(!r.classificationSignals.has(signature))r.classificationSignals.set(signature,{...observation,sequence:i});
   }
   if(r&&e.kind==="team_context_observation")r.reportedTeamContext=pick(d,["source","roundNumber","startNewRace","clanScores","roundWinningClan","pointsLimit","pointsRepartition"]);
   if(r&&e.kind==="finish_order_observation"){
    r.reportedFinishOrder=Array.isArray(d.reportedFinishOrder)?d.reportedFinishOrder:null;
    if(typeof d.reportedFinishOrderTruncated==="boolean")r.reportedFinishOrderTruncated=d.reportedFinishOrderTruncated;
   }
  }else if(e.kind==="spectator_observation"){
   const account=string(d.accountId);
   if(!account||! /^[A-Za-z0-9_-]{1,120}$/.test(account)||d.requestsSpectate!==true||d.source!=="native_spectate_request_without_race_evidence"){
    warnings.add("spectator_observation_unconfirmed");continue;
   }
   if(!spectatorObservations.has(account))spectatorObservations.set(account,{accountId:account,login:string(d.login),name:string(d.displayName),firstSequence:i,source:d.source,spectatorStatus:null});
  }else if(e.kind==="roster_observation"){
   const r=getRound(d);if(r)r.rosterObservation={sequence:i,rosterComplete:bool(d.rosterComplete),
    spectatorListAvailable:bool(d.spectatorListAvailable),truncated:bool(d.truncated),observedPlayers:Array.isArray(d.observedPlayers)?d.observedPlayers:[]};
  }else if(e.kind==="podium"&&current&&current.uid===d.mapUid){
   current.podiumObservations.push({sequence:i,reportedClanScores:numbers(d.reportedClanScores),
    reportedWinningClan:integer(d.reportedWinningClan),reportedRoundNumber:integer(d.reportedRoundNumber),officialPodium:null});
  }else if(e.kind==="capture_stopped"){stopped=true;}
  else if(e.kind==="optional_adapter_unavailable"){
   // Supplemental feed context can fail without erasing valid raw observations.
   // Report the missing evidence, without inferring a result or round classification.
   warnings.add("optional_adapter_unavailable");
  }
  else if(["observation_gap","feed_unavailable","feed_truncated","identity_unavailable","identity_ambiguous","adapter_error"].includes(e.kind)){
   warnings.add(e.kind);if(active)active.observationIssues.add(e.kind);
  }
 }
 if(!maps.length)throw new TypeError("empty_recording");
 if(active){active.kind="interrupted";active.interrupted=true;warnings.add("round_end_not_observed");}
 if(input.complete&&!stopped)warnings.add("capture_stop_not_observed");
 for(const map of maps){
  for(const r of map.rounds){
   r.players=[...r.attempts.values()];
   r.classificationContext=[...r.classificationSignals.values()];r.observationIssues=[...r.observationIssues];
   r.classification=classifyObservedRound(r);
   r.reconstruction=reconstructObservedRound(r);
   delete r.attempts;delete r.warmupSignals;delete r.classificationSignals;
   if(r.partialStart===true)warnings.add("partial_round_start");
  }
  map.rawRoundCount=map.rounds.length+map.podiumObservations.length;
  map.scoringRoundCount=0;map.warmupRoundCount=0;map.podiumCount=0;map.warnings=["official_scoring_unverified"];
  map.classificationCounts={scoring_candidate:0,warmup_candidate:0,interrupted:0,unresolved:0};
  for(const r of map.rounds)map.classificationCounts[r.classification.kind]++;
  map.reconstruction=reconstructObservedMap(map);
 }
 return {format:RECORDER_OBSERVATION_FORMAT,publicationReady:false,sourceName:input.sessionId,sessionId:input.sessionId,
  recordingId:input.recordingId,complete:input.complete,createdTs:null,gameMode:null,session,roomContext,eventCount:input.eventCount,
  eventCounts:counts,...(roomIdentityObservations.length?{roomIdentityObservations}:{}),...(spectatorObservations.size?{spectatorObservations:[...spectatorObservations.values()]}:{}),unassociatedFinishes,maps,warnings:[...warnings].map(code=>({code}))};
}
