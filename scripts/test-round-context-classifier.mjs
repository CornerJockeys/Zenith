import test from "node:test";
import assert from "node:assert/strict";
import {classifyObservedRound,auditLegacyRoundContext} from "../backend/api/src/round-context-classifier.js";
const context=(warmupSignal=false)=>[
 {source:"mlfeed_race_and_teams_counters",warmupSignal,startNewRace:7,roundNumber:0,rulesStartTimeMs:1000},
 {source:"mlfeed_teams_mm_v1",warmupSignal,startNewRace:7,roundNumber:0}];
const player=(i)=>({identityKey:"login:"+i,raceStartTime:1000,spawnIndex:1,
 firstObservation:{sequence:3+i,reportedTotalPoints:10,teamNumber:i<3?1:2}});
const finish=(i,points=6-i)=>({...player(i),sequence:20+i,finishEvidenceId:String(20+i),
 explicitFinish:true,roundAssociation:"observed_attempt",teamNumber:i<3?1:2,reportedRoundPoints:points,reportedTotalPoints:10+points});
const round=(overrides={})=>({startSequence:2,endSequence:30,boundary:"ui_end_round",partialStart:false,interrupted:false,
 classificationContext:context(),observationIssues:[],players:Array.from({length:6},(_,i)=>player(i)),
 finishes:[finish(0),finish(1)],...overrides});
test("full-field warmup remains warmup candidate; low-finisher competitive round remains scoring candidate",()=>{
 const warmup=classifyObservedRound(round({classificationContext:context(true),finishes:Array.from({length:6},(_,i)=>finish(i,0))}));
 assert.equal(warmup.kind,"warmup_candidate");assert.equal(warmup.official,false);
 const scoring=classifyObservedRound(round());assert.equal(scoring.kind,"scoring_candidate");
 assert.equal(scoring.scoreEvidence.length,2);assert.equal(scoring.official,false);
});
test("zero awards, missing clock or incomplete context are unresolved, not DNF or warmup",()=>{
 assert.equal(classifyObservedRound(round({finishes:[]})).kind,"unresolved");
 assert.equal(classifyObservedRound(round({classificationContext:context().slice(1)})).kind,"unresolved");
 const c=context();c[0].rulesStartTimeMs=0;
 assert.equal(classifyObservedRound(round({classificationContext:c})).kind,"unresolved");
 assert.equal(classifyObservedRound(round({partialStart:true})).kind,"unresolved");
 assert.equal(classifyObservedRound(round({interrupted:true})).kind,"interrupted");
 assert.equal(classifyObservedRound(round({observationIssues:["feed_unavailable"]})).kind,"unresolved");
});
test("contradictory counters, warmup awards, ambiguous attempts and mismatched cumulative progression remain unresolved",()=>{
 const c=context();c[1].startNewRace=8;
 assert.equal(classifyObservedRound(round({classificationContext:c})).kind,"unresolved");
 assert.equal(classifyObservedRound(round({classificationContext:context(true)})).kind,"unresolved");
 const p=player(0);assert.equal(classifyObservedRound(round({players:[p,{...p,spawnIndex:2}],finishes:[finish(0)]})).kind,"unresolved");
 assert.equal(classifyObservedRound(round({finishes:[{...finish(0),reportedTotalPoints:17}]})).kind,"unresolved");
 assert.equal(classifyObservedRound(round({finishes:[{...finish(0),explicitFinish:false}]})).kind,"unresolved");
});
const row=(points,award,finished=true)=>({players:[{name:"A",team:1,points,roundPoints:award,finished}]});
test("legacy shadow audit follows delayed awards, resets context per map and never labels zero awards as confirmed warmup",()=>{
 const rounds=[row(0,0),row(0,6),row(6,0,false),row(6,2),{...row(8,0),isOnPodium:true}];
 const data={maps:[{uid:"first",rounds},{uid:"second",rounds}]};
 const report=auditLegacyRoundContext(data);
 for(const m of report)assert.deepEqual(m.rounds.map(r=>r.kind),
 ["opening_zero_award_candidate","scoring_candidate","unresolved","scoring_candidate","podium_observation"]);
 assert.equal(report[0].rounds[1].official,false);
 assert.equal(auditLegacyRoundContext({maps:[{rounds:[row(0,6),row(7,0)]} ]})[0].rounds[0].kind,"unresolved");
});
