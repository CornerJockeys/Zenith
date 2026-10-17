import test from "node:test";
import assert from "node:assert/strict";
import {reconcileMatchSubmissions,compareParsedMatchEvidence} from "../backend/api/src/match-submission-reconciliation.js";
function parsed(){
 return {gameMode:"Cup",maps:[{uid:"m1",finalTeamScores:[0,20,14],
 rounds:[
 {kind:"warmup",players:[{name:"spectator"}]},
 {kind:"scoring",players:[
 {name:"Alice",login:"alice",team:1,finished:true,dnf:false,finishPosition:1,finishTimeMs:50000,roundPoints:10,cumulativePoints:10,roundPointsRecorded:true,cumulativePointsRecorded:true,checkpointTimes:[10000,20000],respawns:0},
 {name:"Bob",login:"bob",team:2,finished:true,dnf:false,finishPosition:2,finishTimeMs:51000,roundPoints:6,cumulativePoints:6,roundPointsRecorded:true,cumulativePointsRecorded:true,checkpointTimes:[11000,21000],respawns:1},
 ]},
 {kind:"scoring",players:[
 {name:"Alice",login:"alice",team:1,finished:true,dnf:false,finishPosition:1,finishTimeMs:49000,roundPoints:10,cumulativePoints:20,roundPointsRecorded:true,cumulativePointsRecorded:true},
 {name:"Bob",login:"bob",team:2,finished:true,dnf:false,finishPosition:2,finishTimeMs:52000,roundPoints:6,cumulativePoints:12,roundPointsRecorded:true,cumulativePointsRecorded:true},
 ]},
 ]}]};
}
const receipt=(id,team,data=parsed(),hash="sha-"+id)=>({submissionId:id,submittingFranchiseKey:team,parsed:data,contentSha256:hash,status:"parsed",archived:true});
const reconcile=(left,right)=>reconcileMatchSubmissions([receipt("one","home",left),receipt("two","away",right)],"home","away");
test("matching opponent submissions pass regardless of JSON player order",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players.reverse();
 assert.equal(reconcile(a,b).status,"pass");
});
test("display-name differences with the same login do not create false conflicts",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players[0].name="ALICE NEW NAME";
 assert.equal(reconcile(a,b).status,"pass");
});
test("warmup differences are preserved but do not alter scoring reconciliation",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[0].players=[{name:"different warmup spectator"}];
 assert.equal(reconcile(a,b).status,"pass");
});
test("two uploads from one team never meet opponent quorum",()=>{
 const r=reconcileMatchSubmissions([receipt("one","home"),receipt("two","home")],"home","away");
 assert.equal(r.status,"blocked");
 assert.ok(r.findings.some(f=>f.code==="independent_submission_quorum_missing"));
});
test("positions cannot be swapped even if points match",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players[0].finishPosition=2;
 const r=reconcile(a,b);
 assert.equal(r.status,"blocked");
 assert.ok(r.findings.some(f=>f.code==="result_value_disagreement"&&f.field==="finishPosition"));
});
test("finish-time disagreements are blocked",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players[0].finishTimeMs=48000;
 const r=reconcile(a,b);
 assert.equal(r.status,"blocked");
 assert.ok(r.findings.some(f=>f.code==="result_value_disagreement"&&f.field==="finishTimeMs"));
});
test("cumulative points and round points are verified independently",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[2].players[0].cumulativePoints=99;
 const r=reconcile(a,b);
 assert.equal(r.status,"blocked");
 assert.ok(r.findings.some(f=>f.field==="cumulativePoints"));
});
test("disagreements in a later scoring round are not overlooked",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[2].players[1].dnf=true;
 assert.ok(reconcile(a,b).findings.some(f=>f.field==="dnf"));
});
test("score defaults cannot stand in for absent source data",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players[0].roundPointsRecorded=false;
 const r=reconcile(a,b);
 assert.equal(r.status,"review");
 assert.ok(r.findings.some(f=>f.code==="source_score_field_missing"));
});
test("missing finishing-order evidence prevents automatic pass",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players[0].finishPosition=null;
 const r=reconcile(a,b);
 assert.equal(r.status,"review");
 assert.ok(r.findings.some(f=>f.code==="result_evidence_missing"&&f.field==="finishPosition"));
});
test("mismatching map IDs and round counts block a result",()=>{
 const a=parsed(),b=parsed();b.maps[0].uid="forged-map";
 assert.ok(reconcile(a,b).findings.some(f=>f.code==="map_identity_disagreement"));
 const c=parsed();c.maps[0].rounds.pop();
 assert.ok(reconcile(a,c).findings.some(f=>f.code==="scoring_round_count_disagreement"));
});
test("checkpoint disagreements require review; high-frequency speeds do not",()=>{
 const a=parsed(),b=parsed();b.maps[0].rounds[1].players[0].checkpointSpeeds=[999];
 assert.equal(reconcile(a,b).status,"pass");
 b.maps[0].rounds[1].players[0].checkpointTimes=[10001,20000];
 assert.equal(reconcile(a,b).status,"review");
});
test("byte-identical submissions from opposing teams require provenance review",()=>{
 const r=reconcileMatchSubmissions([receipt("one","home",parsed(),"same"),receipt("two","away",parsed(),"same")],"home","away");
 assert.equal(r.status,"review");
 assert.ok(r.findings.some(f=>f.code==="cross_team_identical_source_bytes"));
 assert.equal(r.receipts.length,2);
});
test("an unarchived or unparsed team upload cannot count",()=>{
 const base=receipt("one","home");
 const noArchive={...receipt("two","away"),archived:false};
 const r=reconcileMatchSubmissions([base,noArchive],"home","away");
 assert.equal(r.status,"blocked");
 assert.ok(r.findings.some(f=>f.code==="independent_submission_quorum_missing"));
});
test("conflicting resubmissions remain evidence instead of overwriting each other",()=>{
 const divergent=parsed();divergent.maps[0].rounds[1].players[0].roundPoints=99;
 const r=reconcileMatchSubmissions([receipt("one","home"),receipt("two","away"),receipt("three","home",divergent)],"home","away");
 assert.equal(r.status,"blocked");
 assert.equal(r.receipts.length,3);
});
test("game mode and absent matches fail closed",()=>{
 const a=parsed(),b=parsed();b.gameMode="Rounds";
 assert.ok(reconcile(a,b).findings.some(f=>f.code==="game_mode_disagreement"));
 assert.ok(compareParsedMatchEvidence({maps:[]},a).some(f=>f.code==="empty_or_invalid_match_evidence"));
});
