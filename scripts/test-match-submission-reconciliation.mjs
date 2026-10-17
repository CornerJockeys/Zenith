import test from "node:test";
import assert from "node:assert/strict";
import { reconcileMatchSubmissions } from "../backend/api/src/match-submission-reconciliation.js";
const parsed=(points=3)=>({maps:[{uid:"m1",finalTeamScores:[0,5,2],rounds:[
 {kind:"warmup",players:[{name:"x"}]},
 {kind:"scoring",players:[{name:"A",finished:true,roundPoints:points,checkpointTimes:[100,200]}]}
]}]});
const receipt=(id,team,data=parsed())=>({submissionId:id,submittingFranchiseKey:team,parsed:data,contentSha256:"same-hash"});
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
 const result=reconcileMatchSubmissions([receipt("one","home"),{submissionId:"two",submittingFranchiseKey:"away"}],"home","away");
 assert.ok(result.findings.some(f=>f.code==="submission_not_parsed"));
});
