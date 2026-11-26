import test from "node:test";
import assert from "node:assert/strict";
import { reconcileMatchSubmissions } from "../backend/api/src/match-submission-reconciliation.js";
const parsed=(points=3)=>({maps:[{uid:"m1",finalTeamScores:[0,5,2],rounds:[
 {kind:"warmup",players:[{name:"x"}]},
 {kind:"scoring",players:[{name:"A",finished:true,roundPoints:points,checkpointTimes:[100,200]}]}
]}]});
const receipt=(id,team,data=parsed())=>({submissionId:id,submittingFranchiseKey:team,parsed:data,contentSha256:"same-hash",actorId:id,provenanceVersion:1,archived:true,status:"parsed"});
test("matching independent team submissions reconcile",()=>{
 const result=reconcileMatchSubmissions([receipt("one","home"),receipt("two","away")],"home","away");
 assert.equal(result.status,"pass");assert.equal(result.receipts.length,2);
});
test("same-team uploads never meet independent quorum",()=>{
 const result=reconcileMatchSubmissions([receipt("one","home"),receipt("two","home")],"home","away");
 assert.equal(result.status,"blocked");
 assert.ok(result.findings.some(f=>f.code==="independent_submission_quorum_missing"));
});
test("different parsed scores block and preserve submission provenance",()=>{
 const result=reconcileMatchSubmissions([receipt("one","home"),receipt("two","away",parsed(8))],"home","away");
 assert.equal(result.status,"blocked");
 assert.ok(result.findings.some(f=>f.code==="parsed_replay_disagreement"));
 assert.equal(result.receipts.length,2);
});
test("one missing parsed submission cannot be credited",()=>{
 const result=reconcileMatchSubmissions([receipt("one","home"),{submissionId:"two",submittingFranchiseKey:"away",actorId:"two",provenanceVersion:1,archived:true,status:"received"}],"home","away");
 assert.ok(result.findings.some(f=>f.code==="submission_not_parsed"));
});

test("late and uncredited evidence is retained without preventing agreement",()=>{
 const home=receipt("one","home"),away={...receipt("two","away"),timingStatus:"late"};
 const extra={...receipt("three",""),parsed:null,status:"review",integrity:"unverified"};
 const result=reconcileMatchSubmissions([home,away,extra],"home","away");
 assert.equal(result.status,"pass");
 assert.equal(result.receipts.length,3);
 assert.ok(result.findings.some(f=>f.code==="late_submission"&&f.severity==="info"));
});
test("same actor on opposing teams and legacy provenance cannot establish quorum",()=>{
 const home=receipt("one","home"),away=receipt("two","away");
 assert.equal(reconcileMatchSubmissions([home,{...away,actorId:home.actorId}],"home","away").status,"blocked");
 assert.equal(reconcileMatchSubmissions([home,{...away,provenanceVersion:0}],"home","away").status,"blocked");
});
test("finish times, team, DNF, cumulative points and respawns affect reconciliation",()=>{
 const base=parsed();
 Object.assign(base.maps[0].rounds[1].players[0],{finishTimeMs:200,team:1,dnf:false,cumulativePoints:9,respawns:0});
 for(const [field,value] of [["finishTimeMs",201],["team",2],["dnf",true],["cumulativePoints",8],["respawns",1]]){
  const changed=structuredClone(base);changed.maps[0].rounds[1].players[0][field]=value;
  assert.equal(reconcileMatchSubmissions([receipt("one","home",base),receipt("two","away",changed)],"home","away").status,"blocked",field);
 }
 const speed=structuredClone(base);speed.maps[0].rounds[1].players[0].checkpointSpeeds=[300];
 assert.equal(reconcileMatchSubmissions([receipt("one","home",base),receipt("two","away",speed)],"home","away").status,"pass");
});
test("conflicting uncredited parsed evidence triggers review, not extra quorum",()=>{
 const result=reconcileMatchSubmissions([receipt("one","home"),receipt("two","away"),receipt("three","",parsed(8))],"home","away");
 assert.equal(result.status,"review");assert.equal(result.creditedSubmissionIds.length,2);
});
