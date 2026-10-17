import test from "node:test";
import assert from "node:assert/strict";
import { lockMatchVerificationSnapshot } from "../backend/api/src/match-verification-snapshots.js";
const base={match:{matchId:"m1",seasonId:"s1",homeTeamKey:"a",awayTeamKey:"b"},resolution:{unresolved:[]},
  maps:{allowedUids:["map1"]},rules:{formatKnown:true,usageKnown:true,playerEligibilityKnown:true,expectedParticipants:2,enforceSkillDivisions:false,enforceEligibility:true,enforceUsage:true},
  players:[{name:"alice",login:"tm-a",franchiseKey:"a",eligible:true,usageAllowed:true},{name:"bob",login:"tm-b",franchiseKey:"b",eligible:true,usageAllowed:true}]};
const fakeDb={prepare(){throw new Error("No database call expected during invalid snapshot validation")}};
const lock=s=>lockMatchVerificationSnapshot(fakeDb,{leagueId:"Zenith",matchId:"m1",snapshot:s,actorTmidNumber:1});
test("cannot lock snapshot with unknown eligibility or usage",async()=>{
 const candidate=structuredClone(base);candidate.players[0].eligible=null;
 await assert.rejects(lock(candidate),/unresolved_player_permissions/);
 candidate.players[0].eligible=true;candidate.players[1].usageAllowed=null;
 await assert.rejects(lock(candidate),/unresolved_player_permissions/);
});
test("skill divisions need explicit data when enabled",async()=>{
 const candidate=structuredClone(base);candidate.rules.enforceSkillDivisions=true;
 await assert.rejects(lock(candidate),/missing_skill_division/);
 candidate.match.division="AL";
 await assert.rejects(lock(candidate),/unresolved_player_division/);
});
test("missing expected player count prevents snapshot locking",async()=>{
 const candidate=structuredClone(base);candidate.rules.expectedParticipants=null;
 await assert.rejects(lock(candidate),/missing_expected_participants/);
});

test("optional eligibility and usage can remain unknown when disabled",async()=>{
 const candidate=structuredClone(base);
 candidate.rules.enforceEligibility=false;candidate.rules.enforceUsage=false;
 candidate.rules.playerEligibilityKnown=false;candidate.rules.usageKnown=false;
 candidate.players.forEach(p=>{p.eligible=null;p.usageAllowed=null});
 // Valid structure proceeds as far as the version query rather than rejecting permissions.
 await assert.rejects(lock(candidate),/No database call expected/);
});
