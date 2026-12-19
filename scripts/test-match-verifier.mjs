import test from "node:test";
import assert from "node:assert/strict";
import { verifyParsedMatch } from "../backend/api/src/match-verifier.js";
const parsed={maps:[{uid:"map-a",expectedParticipants:2,rounds:[{kind:"warmup",players:[]},{kind:"scoring",roundIndex:1,players:[{name:"alice"},{name:"bob"}]}]}]};
const snapshot={version:"s1-m1",match:{matchId:"m1",seasonId:"s1",division:"AL",homeTeamKey:"h",awayTeamKey:"a"},maps:{orderedUids:["map-a"]},rules:{enforceEligibility:true,enforceUsage:true,expectedParticipants:2,mapCount:1,scoringRoundsPerMap:1,formatKnown:true,usageKnown:true,playerEligibilityKnown:true},players:[{name:"alice",franchiseKey:"h",division:"AL",eligible:true,usageAllowed:true},{name:"bob",franchiseKey:"a",division:"AL",eligible:true,usageAllowed:true}]};
const submissions=[{submittingFranchiseKey:"h"},{submittingFranchiseKey:"a"}];
test("passes only when every requirement matches",()=>{assert.equal(verifyParsedMatch(parsed,snapshot,submissions).status,"pass")});
test("ignores warmups and spectators",()=>{
 const extra={maps:[{...parsed.maps[0],spectators:[{name:"outsider"}],rounds:[{kind:"warmup",players:[{name:"outsider"}]},...parsed.maps[0].rounds]}]};
 assert.equal(verifyParsedMatch(extra,snapshot,submissions).status,"pass");
});
test("requires opposing-team submission quorum",()=>{const r=verifyParsedMatch(parsed,snapshot,[submissions[0],submissions[0]]);assert.equal(r.status,"blocked");assert.ok(r.findings.some(f=>f.code==="submission_quorum_missing"))});
test("flags unexpected map and ineligible racer",()=>{const bad={...snapshot,maps:{orderedUids:["map-b"]},players:[{...snapshot.players[0],eligible:false},snapshot.players[1]]};const r=verifyParsedMatch(parsed,bad,submissions);assert.equal(r.status,"blocked");assert.ok(r.findings.some(f=>f.code==="map_order_mismatch"));assert.ok(r.findings.some(f=>f.code==="ineligible_player"))});
test("missing configuration cannot silently pass",()=>{const r=verifyParsedMatch(parsed,{match:snapshot.match},submissions);assert.equal(r.status,"blocked");assert.ok(r.findings.some(f=>f.code==="unversioned_configuration"))});

test("BYOT without divisions passes when enforcement is disabled",()=>{
 const s={...snapshot,match:{...snapshot.match,division:null},rules:{...snapshot.rules,enforceSkillDivisions:false},players:snapshot.players.map(p=>({...p,division:null}))};
 assert.equal(verifyParsedMatch(parsed,s,submissions).status,"pass");
});
test("skill division enforcement only applies when enabled",()=>{
 const s={...snapshot,rules:{...snapshot.rules,enforceSkillDivisions:true},players:[{...snapshot.players[0],division:"CL"},snapshot.players[1]]};
 const r=verifyParsedMatch(parsed,s,submissions);
 assert.equal(r.status,"blocked");
 assert.ok(r.findings.some(f=>f.code==="division_mismatch"));
});
test("enabled skill divisions require a match division",()=>{
 const s={...snapshot,match:{...snapshot.match,division:null},rules:{...snapshot.rules,enforceSkillDivisions:true}};
 assert.ok(verifyParsedMatch(parsed,s,submissions).findings.some(f=>f.code==="missing_match_config"&&f.field==="division"));
});

test("disabled eligibility and usage accept unknown permission values",()=>{
 const s={...snapshot,rules:{...snapshot.rules,enforceEligibility:false,enforceUsage:false,playerEligibilityKnown:false,usageKnown:false},players:snapshot.players.map(p=>({...p,eligible:null,usageAllowed:null}))};
 assert.equal(verifyParsedMatch(parsed,s,submissions).status,"pass");
});
test("enabled checks fail closed when permissions are unknown",()=>{
 const s={...snapshot,players:snapshot.players.map(p=>({...p,eligible:null,usageAllowed:null}))};
 const r=verifyParsedMatch(parsed,s,submissions);
 assert.equal(r.status,"blocked");assert.ok(r.findings.some(f=>f.code==="ineligible_player"));assert.ok(r.findings.some(f=>f.code==="usage_not_allowed"));
});

test("TMWT room mode is checked separately from map and round counts",()=>{
 const p={...parsed,gameMode:"TMWT"};
 const s={...snapshot,rules:{...snapshot.rules,expectedRoomMode:"TMWT",mapCount:1}};
 assert.equal(verifyParsedMatch(p,s,submissions).status,"pass");
 const wrong=verifyParsedMatch({...p,gameMode:"Rounds"},s,submissions);
 assert.ok(wrong.findings.some(f=>f.code==="room_mode_mismatch"));
 const unknown=verifyParsedMatch({...p,gameMode:null},s,submissions);
 assert.ok(unknown.findings.some(f=>f.code==="room_mode_not_recorded"));
});
test("map count is configured, not hardcoded",()=>{
 const s={...snapshot,rules:{...snapshot.rules,mapCount:5}};
 const result=verifyParsedMatch(parsed,s,submissions);
 assert.ok(result.findings.some(f=>f.code==="map_count_mismatch"&&f.expected===5));
});

test("three-player rosters are not three-racer fields: strict 2v2 validates only active racers",()=>{
 const roster=["h","a"].flatMap(team=>[1,2,3].map(i=>({tmidNumber:(team==="h"?100:200)+i,name:team+i,login:team+"-account-"+i,franchiseKey:team,division:"ML",eligible:true,usageAllowed:true})));
 const s={...snapshot,match:{...snapshot.match,division:"ML",skillDivision:"ML",format:"2v2"},rules:{...snapshot.rules,expectedParticipants:4,enforceSkillDivisions:true,strictParticipantIdentity:true},players:roster};
 const players=roster.filter(p=>!p.name.endsWith("3")).map(p=>({name:p.name,login:p.login}));
 const p={maps:[{uid:"map-a",expectedParticipants:4,rounds:[{kind:"scoring",roundIndex:0,players}],spectators:[{name:"unrelated observer"}]}]};
 assert.equal(verifyParsedMatch(p,s,submissions).status,"pass");
 const extra=structuredClone(p);extra.maps[0].rounds[0].players.push({name:roster[2].name,login:roster[2].login});
 assert.ok(verifyParsedMatch(extra,s,submissions).findings.some(f=>f.code==="round_franchise_field_exceeds_expected"));
 const wrong=structuredClone(p);wrong.maps[0].rounds[0].players[0].login="wrong-account";
 assert.ok(verifyParsedMatch(wrong,s,submissions).findings.some(f=>f.code==="participant_stable_identity_unconfirmed"));
 const duplicate=structuredClone(p);duplicate.maps[0].rounds[0].players[1]={...duplicate.maps[0].rounds[0].players[0]};
 assert.ok(verifyParsedMatch(duplicate,s,submissions).findings.some(f=>f.code==="duplicate_round_participant"));
});

test("personal moderation restriction is independent of optional eligibility and usage",()=>{
 const s={...snapshot,rules:{...snapshot.rules,enforceModeration:true,enforceEligibility:false,enforceUsage:false},players:snapshot.players.map(p=>({...p,moderationActive:false}))};
 assert.equal(verifyParsedMatch(parsed,s,submissions).status,"pass");
 for(const [value,code] of [[true,"moderation_suspended_player"],[null,"moderation_clearance_unknown"]]){
  const blocked={...s,players:[{...s.players[0],moderationActive:value},s.players[1]]};
  const result=verifyParsedMatch(parsed,blocked,submissions);
  assert.equal(result.status,"blocked");assert.ok(result.findings.some(f=>f.code===code));
 }
});

test("managed map lineups require exact stable scoring fields and allow authorized map-boundary changes",()=>{
 const match={...snapshot.match,division:"ML",roundKey:"w1",scheduleVersion:1,scheduledStartAt:100};
 const players=[1,2,3,4,5].map(n=>({tmidNumber:n,name:"P"+n,login:"account-"+n,franchiseKey:n===3||n===4?"a":"h",division:"ML",eligible:true,usageAllowed:true,moderationActive:false}));
 const maps=[[1,2,3,4],[1,5,3,4]].map((ids,mapIndex)=>({mapIndex,players:ids.map(n=>({tmidNumber:n,accountId:"account-"+n,franchiseKey:players.find(p=>p.tmidNumber===n).franchiseKey}))}));
 const lineup={matchId:match.matchId,seasonId:match.seasonId,division:match.division,roundKey:match.roundKey,scheduleVersion:match.scheduleVersion,scheduledStartAt:match.scheduledStartAt,maps};
 const s={...snapshot,match,players,maps:{allowedUids:["map-a"]},rules:{...snapshot.rules,strictParticipantIdentity:true,enforceModeration:true,enforceMatchLineup:true,expectedParticipants:4,mapCount:2},resolution:{matchLineup:{revision:1,lineup}}};
 const evidence={format:"zenith.match-export.v2",maps:maps.map(m=>({uid:"map-a",expectedParticipants:4,rounds:[{kind:"scoring",roundIndex:0,players:m.players.map(p=>({accountId:p.accountId}))}]}))};
 assert.equal(verifyParsedMatch(evidence,s,submissions).status,"pass");
 const wrong=structuredClone(evidence);wrong.maps[1].rounds[0].players[1].accountId="account-2";
 assert.ok(verifyParsedMatch(wrong,s,submissions).findings.some(f=>f.code==="managed_lineup_field_mismatch"&&f.severity==="block"));
 const empty=structuredClone(evidence);empty.maps[1].rounds=[];
 assert.ok(verifyParsedMatch(empty,s,submissions).findings.some(f=>f.code==="managed_lineup_field_mismatch"));
 const absent={...s,resolution:{}};
 assert.ok(verifyParsedMatch(evidence,absent,submissions).findings.some(f=>f.code==="managed_lineup_unconfirmed"));
});
