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
