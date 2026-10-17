import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMatchSubmissions } from "../backend/api/src/match-verification-pipeline.js";

const snapshot={match:{matchId:"m1",seasonId:"s1",homeTeamKey:"home",awayTeamKey:"away"},
 rules:{formatKnown:true,playerEligibilityKnown:true,usageKnown:true,expectedParticipants:2},
 maps:{allowedUids:["one"]},players:[
 {name:"alice",franchiseKey:"home",eligible:true,usageAllowed:true},
 {name:"bob",franchiseKey:"away",eligible:true,usageAllowed:true},
]};
const parsed={maps:[{uid:"one",expectedParticipants:2,rounds:[{kind:"scoring",roundIndex:0,players:[{name:"alice",finished:true,dnf:false,finishPosition:1,finishTimeMs:50000,roundPoints:5,cumulativePoints:5,roundPointsRecorded:true,cumulativePointsRecorded:true},{name:"bob",finished:true,dnf:false,finishPosition:2,finishTimeMs:51000,roundPoints:3,cumulativePoints:3,roundPointsRecorded:true,cumulativePointsRecorded:true}]}]}]};
const submissions=[{submissionId:"one",submittingFranchiseKey:"home",archived:true,status:"parsed",contentSha256:"hash-one",parsed},{submissionId:"two",submittingFranchiseKey:"away",archived:true,status:"parsed",contentSha256:"hash-two",parsed}];
function dbStub(){const queries=[];return {queries,prepare(sql){queries.push(sql);return {bind(){return {async first(){return {version:1,snapshot_json:JSON.stringify(snapshot)}}}}}}}};}
test("pipeline dry-run uses locked versioned snapshot and never writes",async()=>{
 const db=dbStub();const result=await evaluateMatchSubmissions(db,{leagueId:"Zenith",matchId:"m1",submissions});
 assert.equal(result.status,"pass");assert.equal(result.stored,false);
 assert.ok(db.queries.every(sql=>sql.trim().startsWith("SELECT")));
});
test("pipeline blocks disagreement before any outcome publication",async()=>{
 const db=dbStub(),different=structuredClone(parsed);different.maps[0].rounds[0].players[0].roundPoints=9;
 const result=await evaluateMatchSubmissions(db,{leagueId:"Zenith",matchId:"m1",submissions:[submissions[0],{...submissions[1],parsed:different}]});
 assert.equal(result.status,"blocked");assert.ok(result.reconciliation.findings.some(f=>f.code==="result_value_disagreement"));
 assert.equal(result.stored,false);
});
test("pipeline blocks absent historical snapshot",async()=>{
 const db={prepare(){return {bind(){return {async first(){return null}}}}}};
 const result=await evaluateMatchSubmissions(db,{leagueId:"Zenith",matchId:"m1",submissions});
 assert.equal(result.reason,"locked_verification_snapshot_missing");
});
