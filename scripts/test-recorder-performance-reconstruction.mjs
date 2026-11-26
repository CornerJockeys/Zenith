import test from "node:test";
import assert from "node:assert/strict";
import {reconstructObservedRound,reconstructObservedMap,auditObservedCupMap} from "../backend/api/src/recorder-performance-reconstruction.js";
const player=(id,points=0)=>({identityKey:"login:"+id,login:id,accountId:"account-"+id,name:"same name",
 raceStartTime:1000,spawnIndex:1,firstObservation:{sequence:3,teamNumber:1,reportedTotalPoints:points},
 lastObservation:{sequence:4,teamNumber:1,reportedEliminated:false,respawnRequests:0}});
const finish=(p,time=100,award=3)=>({...p,sequence:10,finishEvidenceId:"10"+p.login,
 roundAssociation:"observed_attempt",explicitFinish:true,finishTimeMs:time,teamNumber:1,
 reportedRoundPoints:award,reportedTotalPoints:p.firstObservation.reportedTotalPoints+award,
 checkpointTimes:[0,time],respawnRequests:0});
const round=(players,finishes,extra={})=>({roundIndex:0,startSequence:2,endSequence:20,
 classification:{kind:"scoring_candidate"},players,finishes,...extra});
const reconstruct=r=>({...r,reconstruction:reconstructObservedRound(r)});
test("current-run finish and awards; tied times remain tied, unknown player not assigned DNF",()=>{
 const a=player("a"),b=player("b"),c=player("c"),d=player("d");
 const r=reconstructObservedRound(round([a,b,c,d],[finish(a,100),finish(b,100),finish(c,120)]));
 assert.equal(r.observedParticipantCount,4);assert.equal(r.observedFinishCount,3);
 assert.deepEqual(r.players.map(p=>p.observedFinishPosition),[1,1,3,null]);
 assert.deepEqual(r.players.map(p=>p.observedFinishPositionTied),[true,true,false,null]);
 assert.equal(r.players[3].outcome,"unknown");assert.equal(r.players[3].roundPoints,null);
 assert.equal(r.players[0].roundPoints,3);assert.equal(r.fieldComplete,null);assert.equal(r.official,false);
});
test("unconfirmed candidate, conflicting terminal signals, multiple attempts and alias collisions fail closed",()=>{
 const a=player("a"),b=player("b"),f=finish(a);
 assert.equal(reconstructObservedRound(round([a],[{...f,explicitFinish:false}])).players[0].outcome,"unknown");
 assert.equal(reconstructObservedRound(round([a,{...a,spawnIndex:2}],[f])).players[0].outcome,"unknown");
 assert.equal(reconstructObservedRound(round([a,{...b,accountId:a.accountId}],[f])).players[0].outcome,"unknown");
 assert.equal(reconstructObservedRound(round([{...a,lastObservation:{...a.lastObservation,sequence:11,reportedEliminated:true}}],[f])).players[0].outcome,"unknown");
 assert.equal(reconstructObservedRound(round([{...a,lastObservation:{...a.lastObservation,reportedEliminated:true}}],[])).players[0].outcome,"elimination_observed");
 const bad=reconstructObservedRound(round([a],[{...f,reportedTotalPoints:99}])).players[0];
 assert.equal(bad.outcome,"finish_observed");assert.equal(bad.roundPoints,null);
});
test("map summary excludes warmup observations and does not invent podium results",()=>{
 const a=player("a"),b=player("a",3);
 const map={rounds:[reconstruct(round([a],[finish(a)],{classification:{kind:"warmup_candidate"}})),
  reconstruct(round([a],[finish(a)])),reconstruct(round([b],[finish(b)],{roundIndex:1}))],
  podiumObservations:[{sequence:40,reportedClanScores:[0,4,1],reportedWinningClan:1}]};
 const r=reconstructObservedMap(map);assert.equal(r.players[0].observedRounds,2);
 assert.equal(r.players[0].observedAwardSum,6);assert.equal(r.players[0].scoreContinuity,"consistent_observed_rounds");
 assert.equal(r.finalTeamScores,null);assert.equal(r.winningTeam,null);assert.equal(r.podiumStatus,"reported_only");
 const gap=player("a",7);map.rounds[2]=reconstruct(round([gap],[finish(gap)],{roundIndex:1}));
 assert.equal(reconstructObservedMap(map).players[0].scoreContinuity,"conflict");
});
test("Cup diagnostic requires pre-round finalist threshold and complete consecutive field, never declares official winner",()=>{
 const rules={expectedParticipants:2,cup:{finalistThreshold:3,winnersRequired:1,finishTimeout:10,pointsDistribution:"3,1"}};
 const a=player("a"),b=player("b"),a2=player("a",3),b2=player("b",1);
 const one=reconstruct(round([a,b],[finish(a,100,3),finish(b,120,1)]));
 const two=reconstruct(round([a2,b2],[finish(a2,100,0),finish(b2,120,1)],{roundIndex:1}));
 const r=auditObservedCupMap({rounds:[one,two]},rules);
 assert.deepEqual(r.rounds[0].winnerCandidates,[]);assert.deepEqual(r.winnerCandidates,["login:a"]);
 assert.equal(r.requiredWinnerCountObserved,true);assert.equal(r.official,false);assert.equal(r.finishTimeoutValidated,false);
 assert.equal(auditObservedCupMap({rounds:[two]},rules).requiredWinnerCountObserved,false);
 assert.equal(auditObservedCupMap({rounds:[one,{...two,classification:{kind:"unresolved"}},two]},rules).requiredWinnerCountObserved,false);
});
