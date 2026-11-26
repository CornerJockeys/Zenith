import test from "node:test";
import assert from "node:assert/strict";
import {normalizeLegacyComparison,normalizeRecorderComparison,compareCrossFormatViews,compareCrossFormatEvidence} from "../backend/api/src/cross-format-comparison.js";
const legacyPlayer=(overrides={})=>({name:"Player",finished:true,dnf:false,team:1,points:0,roundPoints:3,nbRespawns:0,respawnTimes:[],cpTimes:[0,220],bestTime:190,...overrides});
const legacy=()=>({maps:[{uid:"school",rounds:[
 {players:[legacyPlayer()]},{isOnPodium:true,teamScores:[0,1,0],players:[legacyPlayer({points:3,roundPoints:0,wsid:"account",login:"login"})]}
]}]});
function recorder({award=3,login="login",account="account",complete=true,checkpointTimes=[0,220]}={}){
 const ctx={mapUid:"school",roundIndex:0,roundActive:true};
 const p={identityKey:"login:"+login,accountId:account,login,displayName:"Changed name",raceStartTime:1000,spawnIndex:1,teamNumber:1};
 const entries=[
 ["session_open",{}],["map_observed",{mapUid:"school"}],["round_begin",{...ctx,partialStart:false}],
 ["race_context_observation",{...ctx,source:"mlfeed_race_and_teams_counters",startNewRace:7,roundNumber:0,rulesStartTimeMs:1000,warmupSignal:false}],
 ["team_context_observation",{...ctx,source:"mlfeed_teams_mm_v1",startNewRace:7,roundNumber:0,warmupSignal:false}],
 ["player_observation",{...ctx,...p,playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment",totalPoints:0}],
 ["finish_observation",{...ctx,...p,finishEvidenceId:"6",finishTimeMs:220,explicitFinish:true,source:"mlfeed_explicit_finish",roundAssociation:"observed_attempt",attemptObservedInRound:true,checkpointTimes,roundPoints:award,totalPoints:award,respawnRequests:0}],
 ["round_end",{...ctx,boundary:"ui_end_round",interrupted:false}],
 ["podium",{...ctx,reportedClanScores:[0,1,0]}],["capture_stopped",{}]];
 const events=entries.map(([kind,data],sequence)=>({kind,data,sequence,capturedAtMs:String(sequence*25)}));
 return {source:"zenith-recorder",schemaVersion:1,sessionId:"match-1",recordingId:"journal-1",complete,eventCount:events.length,events};
}
test("raw formats normalize score timing and stable identities; best time is never treated as current finish",()=>{
 const a=normalizeLegacyComparison(legacy()),b=normalizeRecorderComparison(recorder());
 const p=a.maps[0].rounds[0].players[0];
 assert.equal(p.reportedBestTimeMs,190);assert.equal(p.finishTimeMs,null);assert.equal(p.cumulativePoints,3);
 assert.equal(p.accountId,"account");assert.equal(b.maps[0].rounds[0].players[0].cumulativePoints,3);
 const r=compareCrossFormatEvidence(legacy(),recorder());
 assert.equal(r.status,"insufficient_evidence");assert.equal(r.coverage.playersMatched,1);
 assert.equal(r.coverage.fieldsDisagreed,0);assert.ok(r.coverage.fieldsAgreed>0);assert.equal(r.publicationReady,false);
 assert.ok(r.findings.some(f=>f.code==="current_run_finish_time_unconfirmed"));
});
test("score and checkpoint differences are diagnostic, unknowns remain unknown",()=>{
 const r=compareCrossFormatEvidence(legacy(),recorder({award:4,checkpointTimes:[0,219]}));
 assert.equal(r.status,"observed_disagreement");assert.ok(r.findings.some(f=>f.field==="roundPoints"));
 assert.ok(r.findings.some(f=>f.field==="checkpointTimes"));assert.equal(r.official,false);
 const q=compareCrossFormatEvidence(legacy(),recorder(),{maxFindings:1});
 assert.ok(q.totalFindings>=q.findings.length);
});
test("matching display name does not establish identity; conflicting account and login aliases do not match",()=>{
 const r=compareCrossFormatEvidence(legacy(),recorder({account:"other"}));
 assert.equal(r.coverage.playersMatched,0);assert.equal(r.status,"insufficient_evidence");
 const a=normalizeLegacyComparison(legacy()),b=normalizeRecorderComparison(recorder());
 b.maps[0].rounds[0].players.push({...b.maps[0].rounds[0].players[0]});
 assert.equal(compareCrossFormatViews(a,b).coverage.playersMatched,0);
});
test("map or round alignment is never guessed; unconfirmed warmup remains advisory",()=>{
 const a=normalizeLegacyComparison(legacy()),b=normalizeRecorderComparison(recorder());
 b.maps[0].uid="other";assert.equal(compareCrossFormatViews(a,b).coverage.roundsCompared,0);
 b.maps[0].uid="school";b.maps[0].context.unshift({kind:"unresolved"});
 assert.equal(compareCrossFormatViews(a,b).coverage.roundsCompared,0);
 const raw=legacy();raw.maps[0].rounds.unshift({players:[legacyPlayer({roundPoints:0})]});
 assert.ok(compareCrossFormatEvidence(raw,recorder()).findings.some(f=>f.code==="legacy_warmup_unconfirmed"));
});
