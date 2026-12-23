import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {parseMatchEvidence,parseMatchExport} from "../backend/api/src/match-export-parser.js";
import {isObservationOnly} from "../backend/api/src/recorder-journal-parser.js";
import {verifyParsedMatch} from "../backend/api/src/match-verifier.js";
import {reconcileMatchSubmissions} from "../backend/api/src/match-submission-reconciliation.js";
import {permanentRecordingError} from "../backend/api/src/replay-recovery.js";
const ctx={mapUid:"school",roundIndex:0,roundActive:true};
const identity={identityKey:"login:one",login:"one",displayName:"Same Name",accountId:"account-one",raceStartTime:1000,spawnIndex:1};
function journal(entries,complete=true){
 const events=entries.map(([kind,data],sequence)=>({kind,data,sequence,capturedAtMs:String(sequence*25)}));
 return {source:"zenith-recorder",schemaVersion:1,sessionId:"match-1",recordingId:"test-id",complete,eventCount:events.length,events};
}
const open=["session_open",{observedRoomId:"test-server"}],map=["map_observed",{mapUid:"school"}],begin=["round_begin",{...ctx,partialStart:false}],end=["round_end",{...ctx,interrupted:false,boundary:"ui_end_round"}],stop=["capture_stopped",{}];
test("observational journal retains current-run finish, delayed confirmation, score and speed, never official stats",()=>{
 const raw=journal([open,map,begin,
 ["player_observation",{...ctx,...identity,playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment",checkpointTimes:[0,100],respawnRequests:0}],
 ["checkpoint_observation",{...ctx,...identity,checkpointCount:1,checkpointTimeMs:100,speedKph:0,source:"remote_script_api_nearest_race_clock",speedEstimated:true}],
 ["finish_observation",{...ctx,...identity,finishEvidenceId:"5",finishTimeMs:220,source:"mlfeed_current_run_terminal_waypoint",explicitFinish:false,attemptObservedInRound:true,roundAssociation:"observed_attempt",checkpointTimes:[0,100,220],roundPoints:0,totalPoints:0}],
 end,["finish_confirmation",{...ctx,...identity,finishEvidenceId:"5",finishTimeMs:220,source:"mlfeed_explicit_finish"}],
 ["finish_score_observation",{...ctx,...identity,finishEvidenceId:"5",roundPoints:3,totalPoints:7,source:"mlfeed_score_observed_after_finish"}],
 ["podium",{...ctx,reportedClanScores:[0,5,2]}],stop]);
 const p=parseMatchEvidence(raw),m=p.maps[0],r=m.rounds[0];
 assert.equal(isObservationOnly(p),true);assert.equal(p.publicationReady,false);
 assert.equal(r.kind,"unclassified");assert.equal(r.officialScoring,null);assert.equal(m.scoringRoundCount,0);
 assert.equal(r.finishes[0].finishTimeMs,220);assert.equal(r.finishes[0].explicitFinish,true);assert.equal(r.finishes[0].reportedRoundPoints,3);
 assert.equal(r.players[0].checkpointObservations[0].speedKph,0);assert.equal(r.players[0].lastObservation.reportedFinished,false);
 assert.equal(m.finalTeamScores,null);assert.deepEqual(m.podiumObservations[0].reportedClanScores,[0,5,2]);assert.deepEqual(m.participants,[]);
 assert.equal(p.createdTs,null);assert.deepEqual(parseMatchEvidence(raw),p);
});
test("warmup signals and incomplete rounds do not establish official scoring, DNF or spectator status",()=>{
 const raw=journal([open,map,begin,["team_context_observation",{...ctx,warmupSignal:true,competitionModeValidated:false}],
 ["finish_observation",{...ctx,...identity,finishEvidenceId:"4",finishTimeMs:220,source:"mlfeed_explicit_finish",explicitFinish:true,roundAssociation:"uncertain",attemptObservedInRound:false}],
 ["player_not_observed",{...ctx,...identity}],["round_interrupted",{...ctx,interrupted:true}],
 ["map_observed",{mapUid:"school"}],["round_begin",{...ctx,roundIndex:1,partialStart:true}],
 ["race_context_observation",{...ctx,roundIndex:1,warmupSignal:false}],["team_context_observation",{...ctx,roundIndex:1,warmupSignal:true}]],false);
 const p=parseMatchEvidence(raw);assert.equal(p.maps.length,2);assert.equal(p.unassociatedFinishes.length,1);
 assert.equal(p.maps[0].rounds[0].warmupObservation,true);assert.equal(p.maps[0].rounds[0].kind,"interrupted");
 assert.equal(p.maps[1].rounds[0].kind,"interrupted");assert.equal(p.maps[1].rounds[0].warmupObservation,"conflict");
 assert.deepEqual(p.maps[0].rounds[0].players,[]);assert.deepEqual(p.maps[0].spectators,[]);
 assert.ok(p.warnings.some(w=>w.code==="recording_not_finalized"));
});
test("invalid sequences and versions are permanent review failures; legacy parser unchanged",()=>{
 const raw=journal([open,map,begin,end,stop]);raw.events[2].sequence=9;
 assert.throws(()=>parseMatchEvidence(raw),/invalid_recorder_journal/);
 assert.throws(()=>parseMatchEvidence({...raw,schemaVersion:2}),/unsupported_recorder_journal_version/);
 assert.equal(permanentRecordingError(new Error("invalid_recorder_journal")),true);
 const legacy={maps:[{uid:"school",rounds:[{players:[]}]}]};
 assert.deepEqual(parseMatchEvidence(legacy),parseMatchExport(legacy));
});
test("observational receipts cannot establish independent quorum or verify",()=>{
 const parsed=parseMatchEvidence(journal([open,map,begin,end,stop]));
 const rows=["home","away"].map(team=>({submissionId:team,actorId:team,submittingFranchiseKey:team,provenanceVersion:1,archived:true,status:"parsed",parsed}));
 const result=reconcileMatchSubmissions(rows,"home","away");
 assert.equal(result.status,"blocked");assert.deepEqual(result.creditedSubmissionIds,[]);
 assert.equal(result.receipts.length,2);assert.ok(result.findings.some(f=>f.code==="recorder_observation_only"));
 const verified=verifyParsedMatch(parsed,{match:{matchId:"match-1"},version:"1"});
 assert.equal(verified.status,"blocked");assert.equal(verified.findings[0].code,"recorder_observation_only");
});

test("journal classification uses matching active context and pre-finish score baseline without publishing",()=>{
 const context=[
  ["race_context_observation",{...ctx,source:"mlfeed_race_and_teams_counters",startNewRace:7,roundNumber:0,rulesStartTimeMs:1000,warmupSignal:false}],
  ["team_context_observation",{...ctx,source:"mlfeed_teams_mm_v1",startNewRace:7,roundNumber:0,warmupSignal:false}]
 ];
 const entries=[open,map,begin,...context,
 ["player_observation",{...ctx,...identity,playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment",totalPoints:4,teamNumber:1}],
 ["finish_observation",{...ctx,...identity,finishEvidenceId:"6",finishTimeMs:220,source:"mlfeed_explicit_finish",explicitFinish:true,attemptObservedInRound:true,roundAssociation:"observed_attempt",roundPoints:3,totalPoints:4,teamNumber:1}],
 end,
 ["finish_score_observation",{...ctx,roundActive:false,...identity,finishEvidenceId:"6",roundPoints:3,totalPoints:7,teamNumber:1,source:"mlfeed_score_observed_after_finish"}],
 ["team_context_observation",{...ctx,roundActive:false,source:"mlfeed_teams_mm_v1",startNewRace:8,roundNumber:1,warmupSignal:true}],
 stop];
 const p=parseMatchEvidence(journal(entries)),r=p.maps[0].rounds[0];
 assert.equal(p.format,"zenith.recorder-journal.observations.v3");
 assert.equal(r.classification.kind,"scoring_candidate");assert.equal(r.classification.scoreEvidence[0].before,4);
 assert.equal(r.classificationContext.length,2);assert.equal(r.officialScoring,null);assert.equal(r.kind,"unclassified");
 assert.equal(p.maps[0].classificationCounts.scoring_candidate,1);assert.equal(p.maps[0].scoringRoundCount,0);
 assert.equal(r.reconstruction.players[0].outcome,"finish_observed");
 assert.equal(r.reconstruction.players[0].roundPoints,3);
 assert.equal(r.reconstruction.players[0].cumulativePoints,7);
 assert.equal(r.reconstruction.fieldComplete,null);
 assert.equal(p.maps[0].reconstruction.players[0].observedAwardSum,3);
 assert.equal(p.maps[0].reconstruction.finalTeamScores,null);
 assert.equal(isObservationOnly({format:"zenith.recorder-journal.observations.v2"}),true);
 assert.equal(isObservationOnly(p),true);assert.equal(isObservationOnly({format:"zenith.recorder-journal.observations.v1"}),true);
 const missing=entries.filter(([kind])=>kind!=="finish_score_observation");
 assert.equal(parseMatchEvidence(journal(missing)).maps[0].rounds[0].classification.kind,"unresolved");
});

// Static integration guards, not an AngelScript runtime/filesystem test.
test("recorder local layout keeps UUID metadata stable and scans known categories",()=>{
 const source=name=>readFileSync(new URL("../zenith-recorder/src/"+name,import.meta.url),"utf8");
 const folders=source("RecordingFolders.as"),capture=source("CaptureJournal.as"),delivery=source("RecordingDelivery.as"),local=source("LocalRecordingManager.as"),build=source("RecorderBuild.as");
 assert.match(folders,/Matches/);assert.match(folders,/Scrims/);assert.match(folders,/Unassigned/);
 assert.match(build,/const string RecordingsRoot\s*=\s*"ZenithRecorder";/);
 assert.match(build,/const string ExportsRoot\s*=\s*"ZenithRecorderExports";/);
 assert.match(folders,/string root\s*=\s*RecorderBuild::RecordingsRoot;/);
 assert.match(folders,/IO::IndexFolder\(\s*IO::FromStorageFolder\(root\),\s*false\)/);
 assert.match(folders,/IO::IndexFolder\(\s*IO::FromStorageFolder\(root\s*\+\s*"\/"\s*\+\s*category\),\s*false\)/);
 assert.match(capture,/RecordingFolders::CapturePath\(\s*captureKey/);
 assert.match(delivery,/RecordingFolders::Scan\(\s*paths,\s*misplacedIds\)/);
 assert.match(delivery,/IO::FromStorageFolder\(RecorderBuild::RecordingsRoot\s*\+\s*"\/"\s*\+\s*item\.id\s*\+\s*"-"\s*\+\s*suffix\s*\+\s*"\.json"\)/);
 assert.match(local,/IO::FromStorageFolder\(RecorderBuild::RecordingsRoot\s*\+\s*"\/"\s*\+\s*item\.id\s*\+\s*"-local-"/);
 assert.match(local,/IO::FromStorageFolder\(RecorderBuild::ExportsRoot\s*\+\s*"\/"\s*\+\s*category\s*\+\s*"\/"/);
 assert.ok(source("GameplayCapture.as").includes('bound ? sessionMode : ""'));
});

test("session spectator requests deduplicate by stable account, never imply official spectator or racer status",()=>{
 const spectator=(accountId,displayName="Same Name")=>["spectator_observation",{...ctx,accountId,displayName,requestsSpectate:true,source:"native_spectate_request_without_race_evidence"}];
 const raw=journal([open,map,begin,spectator("account-a"),spectator("account-b"),spectator("account-c"),spectator("account-d"),end,
 ["map_observed",{mapUid:"school"}],["round_begin",{...ctx,roundIndex:1,partialStart:false}],
 spectator("account-a","Renamed"),spectator("account-e"),spectator(null),
 ["player_observation",{...ctx,roundIndex:1,...identity,accountId:"account-a",playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment"}],
 ["round_end",{...ctx,roundIndex:1,boundary:"ui_end_round"}],stop]);
 const p=parseMatchEvidence(raw);
 assert.deepEqual(p.spectatorObservations.map(x=>x.accountId),["account-a","account-b","account-c","account-d","account-e"]);
 assert.ok(p.spectatorObservations.every(x=>x.spectatorStatus===null));
 assert.equal(p.spectatorObservations[0].name,"Same Name");
 assert.equal(p.maps[1].rounds[0].players[0].accountId,"account-a");
 assert.equal(p.publicationReady,false);
 assert.ok(p.warnings.some(w=>w.code==="spectator_observation_unconfirmed"));
 assert.equal(Object.hasOwn(parseMatchEvidence(journal([open,map,begin,end,stop])),"spectatorObservations"),false);
});
test("spectator dedup set belongs to session, not round reset (source guard only)",()=>{
 const s=readFileSync(new URL("../zenith-recorder/src/GameplayCapture.as",import.meta.url),"utf8");
 assert.match(s,/dictionary observedSpectatorAccounts;/);
 assert.doesNotMatch(s.slice(s.indexOf("void ResetPlayers()"),s.indexOf("string ObservedServerLogin()")),/observedSpectatorAccounts/);
 assert.match(s,/ResetPlayers\(\);\s*observedSpectatorAccounts.DeleteAll\(\);/);
 assert.match(s,/InstanceValidation::ValidIdentifier\(accountId\)\s*&&\s*spectateRequest == "yes"/);
 assert.match(s,/!observedSpectatorAccounts\.Exists\(accountId\)/);
 assert.match(s,/spectator\["accountId"\]\s*=\s*accountId;/);
 assert.match(s,/observedSpectatorAccounts\.Set\(accountId,\s*true\)/);
 assert.match(s,/spectateRequest == "yes"/);
});

test("Recorder scrim shadow candidate reuses scoring calculation and rejects unresolved facts",async()=>{
 const {inspectRecorderScrimCandidate}=await import("../backend/api/src/recorder-scrim-candidate.js");
 const plan={maps:[{uid:"school"}],participants:[1,2,3,4].map(id=>({tmidNumber:id,accountId:"account-"+id,side:id<=2?"A":"B"}))};
 const validity={rules:{mapCount:1,minScoringRoundsPerMap:1},scoring:{method:"reported_round_points_sum_v1",dnfTreatment:"zero_only",tieTreatment:"allow_draw",minimumFinishesPerMap:1}};
 // Synthetic reconstruction fixture: not a native game or end-to-end parser test.
 const players=plan.participants.map((p,i)=>({accountId:p.accountId,participation:"observed",outcome:"finish_observed",finishTimeMs:1000+i,teamNumber:i<2?2:1,pointsBefore:0,roundPoints:4-i,cumulativePoints:4-i,reasons:[]}));
 const parsed={format:"zenith.recorder-journal.observations.v3",publicationReady:false,complete:true,warnings:[],unassociatedFinishes:[],maps:[{uid:"school",rounds:[{roundIndex:0,classification:{kind:"warmup_candidate",official:false},endSequence:5},{roundIndex:1,classification:{kind:"scoring_candidate",official:false},endSequence:15,reconstruction:{official:false,players}}],podiumObservations:[{sequence:16,reportedClanScores:[0,1,2]}]}]};
 const read=p=>inspectRecorderScrimCandidate(p,plan,validity),good=read(parsed);
 assert.equal(good.status,"calculated_observation");assert.deepEqual(good.candidate.sidePoints,{A:7,B:3});
 assert.equal(good.candidate.outcome,"A");assert.equal(good.competitiveCreditAllowed,false);assert.equal(good.candidate.scoringVerified,false);
 assert.deepEqual(good.selection,[{mapIndex:0,rounds:[{roundIndex:0,kind:"non_scoring"},{roundIndex:1,kind:"scoring"}]}]);
 for(const mutate of [
  p=>p.complete=false,
  p=>p.maps[0].uid="wrong-map",
  p=>p.maps[0].rounds[0].classification.kind="unresolved",
  p=>p.maps[0].rounds[1].reconstruction.players.pop(),
  p=>p.maps[0].rounds[1].reconstruction.players[0].accountId="unexpected",
  p=>p.maps[0].rounds[1].reconstruction.players[0].teamNumber=1,
  p=>p.maps[0].rounds[1].reconstruction.players[0].outcome="elimination_observed",
  p=>p.maps[0].rounds[1].reconstruction.players[0].roundPoints=null,
  p=>p.maps[0].rounds[1].reconstruction.players[0].pointsBefore=9,
  p=>p.maps[0].podiumObservations=[],
  p=>p.unassociatedFinishes.push({}),
  p=>p.warnings.push({code:"observation_gap"})
 ]){const copy=structuredClone(parsed);mutate(copy);const bad=read(copy);assert.equal(bad.status,"review");assert.equal(bad.candidate,null);assert.equal(bad.competitiveCreditAllowed,false);}
});

test("independent opposing Recorder candidate comparison uses every scoring fact and never grants credit",async()=>{
 const {compareRecorderScrimCandidates}=await import("../backend/api/src/recorder-scrim-comparison.js");
 const plan={participants:[{tmidNumber:1,side:"A"},{tmidNumber:2,side:"A"},{tmidNumber:3,side:"B"},{tmidNumber:4,side:"B"}]};
 const candidate={status:"calculated",scoringVerified:false,competitiveCreditAllowed:false,findings:[],outcome:"A",maps:[{rounds:[{players:[{tmidNumber:1,points:4,finishTimeMs:1000}]}]}]};
 const make=(receiptId,tmidNumber,hash)=>({receiptId,tmidNumber,rawSha256:hash.repeat(64),integrity:"verified",comparison:"observation_only",recorderCandidate:{status:"calculated_observation",scoringVerified:false,competitiveCreditAllowed:false,findings:[],selection:[{mapIndex:0,rounds:[{roundIndex:0,kind:"scoring"}]}],candidate:structuredClone(candidate)}});
 const a=make("a",1,"a"),b=make("b",3,"b"),opts={coverageComplete:true,contextConfirmed:true};
 const compare=(rows,o=opts)=>compareRecorderScrimCandidates(rows,plan,o);
 const good=compare([a,b]);assert.equal(good.status,"observational_agreement");assert.equal(good.competitiveCreditAllowed,false);assert.equal(good.independenceVerified,false);
 assert.deepEqual(good.groups,[["a","b"]]);assert.deepEqual(good.distinctSubmitters,[1,3]);
 const conflict=structuredClone(b);conflict.recorderCandidate.candidate.maps[0].rounds[0].players[0].finishTimeMs++;
 for(const [rows,o] of [
  [[a],opts],[[a,make("b",1,"b")],opts],[[a,make("b",2,"b")],opts],[[a,make("b",3,"a")],opts],
  [[a,b,conflict],opts],[[a,b,{receiptId:"c",integrity:"unverified"}],opts],
  [[a,b],{...opts,coverageComplete:false}],[[a,b],{...opts,contextConfirmed:false}]
 ]){const bad=compare(rows,o);assert.equal(bad.status,"review");assert.equal(bad.candidate,null);assert.equal(bad.competitiveCreditAllowed,false);}
 assert.ok(compare([a,conflict]).findings.some(f=>f.code==="recorder_comparison_disagreement"));
});

test("raw two-map Recorder journals flow through parser, candidate and opposing comparison",async()=>{
 const {inspectRecorderScrimCandidate}=await import("../backend/api/src/recorder-scrim-candidate.js");
 const {compareRecorderScrimCandidates}=await import("../backend/api/src/recorder-scrim-comparison.js");
 const plan={maps:[{uid:"school"},{uid:"mountain"}],participants:[1,2,3,4].map(id=>({tmidNumber:id,accountId:"account-"+id,side:id<=2?"A":"B"}))};
 const validity={rules:{enabled:true,mapCount:2,minScoringRoundsPerMap:2},scoring:{method:"reported_round_points_sum_v1",dnfTreatment:"zero_only",tieTreatment:"allow_draw",minimumFinishesPerMap:2}};
 function build(observer,{conflict=false,missing=false}={}){
  const entries=[open];let index=0;
  for(const {uid} of plan.maps){
   entries.push(["map_observed",{mapUid:uid}]);
   for(let round=0;round<3;round++,index++){
    const context={mapUid:uid,roundIndex:index,roundActive:true};
    const warmup=round===0;
    entries.push(["round_begin",{...context,partialStart:false}],
     ["race_context_observation",{...context,source:"mlfeed_race_and_teams_counters",startNewRace:index+1,roundNumber:round,rulesStartTimeMs:1000+index*1000,warmupSignal:warmup}],
     ["team_context_observation",{...context,source:"mlfeed_teams_mm_v1",startNewRace:index+1,roundNumber:round,warmupSignal:warmup}]);
    const order=observer===1?[1,2,3,4]:[4,3,2,1];
    const pending=[];
    for(const id of order){
     const player={identityKey:"login:"+id,accountId:"account-"+id,login:"login-"+id,displayName:"Player "+id,raceStartTime:1000+index*1000,spawnIndex:1,teamNumber:id<=2?2:1};
     const award=warmup?0:5-id,before=warmup?0:(round-1)*award;
     entries.push(["player_observation",{...context,...player,localPlayer:id===observer,playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment",totalPoints:before,roundPoints:0}]);
     if(missing&&uid==="mountain"&&round===2&&id===4)continue;
     const finishEvidenceId=String(entries.length),finishTimeMs=1000+id*100+(conflict&&uid==="mountain"&&round===2&&id===4?1:0);
     entries.push(["finish_observation",{...context,...player,finishEvidenceId,finishTimeMs,source:"mlfeed_explicit_finish",explicitFinish:true,attemptObservedInRound:true,roundAssociation:"observed_attempt",roundPoints:0,totalPoints:before}]);
     pending.push(["finish_score_observation",{...context,roundActive:false,...player,finishEvidenceId,roundPoints:award,totalPoints:before+award,source:"mlfeed_score_observed_after_finish"}]);
    }
    entries.push(["round_end",{...context,boundary:round===2?"ui_podium":"ui_end_round",interrupted:false}],...pending);
   }
   entries.push(["podium",{mapUid:uid,reportedClanScores:[0,1,2],reportedWinningClan:2}]);
  }
  entries.push(stop);
  return {...journal(entries),sessionId:"scrim-1",recordingId:"observer-"+observer};
 }
 async function receipt(observer,opts){
  const raw=build(observer,opts),parsed=parseMatchEvidence(raw);
  const rawSha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(raw)))),b=>b.toString(16).padStart(2,"0")).join("");
  return {receiptId:"receipt-"+observer,tmidNumber:observer,rawSha256,integrity:"verified",comparison:"observation_only",recorderCandidate:inspectRecorderScrimCandidate(parsed,plan,validity)};
 }
 const a=await receipt(1),b=await receipt(3),opts={coverageComplete:true,contextConfirmed:true};
 assert.equal(a.recorderCandidate.status,"calculated_observation",JSON.stringify(a.recorderCandidate.findings));
 assert.equal(b.recorderCandidate.status,"calculated_observation",JSON.stringify(b.recorderCandidate.findings));
 assert.deepEqual(a.recorderCandidate.candidate.sidePoints,{A:28,B:12});
 assert.equal(a.recorderCandidate.candidate.maps[0].rounds.length,2);
 assert.notEqual(a.rawSha256,b.rawSha256);
 const agreed=compareRecorderScrimCandidates([a,b],plan,opts);
 assert.equal(agreed.status,"observational_agreement");
 assert.equal(agreed.competitiveCreditAllowed,false);
 const changed=compareRecorderScrimCandidates([a,await receipt(3,{conflict:true})],plan,opts);
 assert.ok(changed.findings.some(f=>f.code==="recorder_comparison_disagreement"));
 const incomplete=await receipt(3,{missing:true});
 assert.equal(incomplete.recorderCandidate.status,"review");
 assert.equal(compareRecorderScrimCandidates([a,incomplete],plan,opts).candidate,null);
});
