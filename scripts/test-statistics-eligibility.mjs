import test from "node:test";
import assert from "node:assert/strict";
import {projectStatisticsEligibility,statisticsRosterScope,readStatisticsEligibility} from "../backend/api/src/statistics-eligibility.js";
const ctx={leagueId:"Zenith",seasonId:"s1",division:"D1",stage:"regular"};
const access={actorTmidNumber:1,franchiseAssignments:[]};
const e={status:"ready",asOf:100,data:{...ctx,schema:"zenith.eligibility.v1",complete:true,rows:[{tmidNumber:1,franchiseKey:"A",eligible:true,eligibleThrough:"2026-12-20",daysRemaining:1,warning:true,reviewedTmidNumber:99,reason:"private"},{tmidNumber:2,franchiseKey:"A",eligible:false},{tmidNumber:3,franchiseKey:"B",eligible:true}]}};
const u={status:"ready",asOf:90,data:{usage:{...ctx,schema:"zenith.usage-ledger.v1",complete:true,limit:3,slots:[{tmidNumber:1,franchiseKey:"A",slotKey:"A",remaining:1,usageAllowed:true,observedCurrentEpochCharges:2,epoch:99},{tmidNumber:2,franchiseKey:"A",slotKey:"B",remaining:0},{tmidNumber:3,franchiseKey:"B",slotKey:"A",remaining:3}],players:[{tmidNumber:1,playedMatches:1,ncpCharges:1},{tmidNumber:2,playedMatches:3,ncpCharges:0},{tmidNumber:3,playedMatches:2,ncpCharges:0},{tmidNumber:99,playedMatches:7}]}}};
const read=(scope,a=access,elig=e,usage=u)=>projectStatisticsEligibility({...ctx,scope},a,elig,usage);
test("self scope never exposes a teammate or staff notes even for a GM",()=>{
 const a={...access,isAdmin:true,franchiseAssignments:[{position:"gm",franchiseKey:"A"}]};
 const r=read("self",a);assert.equal(r.teamAvailable,true);
 assert.deepEqual(r.eligibility.rows.map(x=>x.tmidNumber),[1]);assert.deepEqual(r.usage.slots.map(x=>x.tmidNumber),[1]);assert.deepEqual(r.usage.personal.map(x=>x.tmidNumber),[1]);
 assert.equal(r.eligibility.rows[0].reason,undefined);assert.equal(r.usage.slots[0].epoch,undefined);
});
test("GM and captain roster scope, unscoped and other tier captains denied",()=>{
 assert.throws(()=>read("team"),/statistics_team_access_required/);
 for(const assignment of [{position:"gm",franchiseKey:"A"},{position:"agm",franchiseKey:"A"},{position:"captain",franchiseKey:"A",captainSeasonId:"s1",captainDivision:"D1"}]){
  const r=read("team",{...access,franchiseAssignments:[assignment]});assert.deepEqual(r.eligibility.rows.map(x=>x.tmidNumber),[1,2]);assert.deepEqual(r.usage.personal.map(x=>x.tmidNumber),[1,2]);
 }
 for(const assignment of [{position:"captain",franchiseKey:"A"},{position:"captain",franchiseKey:"A",captainSeasonId:"s1",captainDivision:"D2"},{position:"captain",franchiseKey:"A",captainSeasonId:"s2",captainDivision:"D1"}])assert.throws(()=>read("team",{...access,franchiseAssignments:[assignment]}),/statistics_team_access_required/);
 const staff={department:"ops",position:"lead",scopeType:"division",scopeKey:"D1"};
 assert.equal(read("team",{...access,staffAssignments:[staff]}).eligibility.rows.length,3);
 assert.throws(()=>read("team",{...access,opsLeadPlus:true,staffAssignments:[{...staff,scopeKey:"D2"}]}),/statistics_team_access_required/);
 assert.throws(()=>read("team",{...access,opsLeadPlus:true,staffAssignments:[{...staff,scopeType:"franchise",scopeKey:"A"}]}),/statistics_team_access_required/);
});
test("missing and stale snapshots are distinct; incomplete usage cannot assert clearance",()=>{
 const r=read("self",access,{status:"stale",data:e.data},{...u,data:{usage:{...u.data.usage,complete:false}}});
 assert.deepEqual(r.eligibility.rows,[]);assert.equal(r.usage.slots[0].remaining,null);assert.equal(r.usage.slots[0].usageAllowed,null);assert.equal(r.usage.personal[0].ncpCharges,1);
 assert.throws(()=>read("self",access,{...e,data:{...e.data,division:"D2"}}),/statistics_projection_invalid/);
 assert.equal(statisticsRosterScope(access,{...ctx,scope:"self"}).visible("B",2),false);
});

test("read adapter validates season/division and resolves identities only for authorized rows",async()=>{
 const calls=[];
 const db={prepare(q){return {bind(...args){calls.push([q,args]);return {first:async()=>({status:"active"}),all:async()=>({results:[{tmid_number:1,tm_name:"Driver"}]})}}}}};
 const deps={policy:async()=>({policy:{divisions:["D1"]}}),eligibility:async()=>e,projection:async()=>u,now:100};
 const r=await readStatisticsEligibility(db,{...ctx,scope:"self"},access,deps);
 assert.equal(r.eligibility.rows[0].displayName,"Driver");assert.deepEqual(calls[1][1],["Zenith","[1]"]);
 const n=calls.length;
 await assert.rejects(readStatisticsEligibility(db,{...ctx,scope:"team"},access,deps),/statistics_team_access_required/);assert.equal(calls.length,n);
 await assert.rejects(readStatisticsEligibility(db,{...ctx,division:"D2",scope:"self"},access,deps),/statistics_scope_unavailable/);
});

import {canActForFranchise} from "../backend/api/src/franchise-access.js";
import {canScoutDivision} from "../backend/api/src/statistics-scouting.js";
test("combined release uses scoped captain authority consistently across scheduling and statistics",()=>{
 const match={season_id:"s1",division:"D1"};
 for(const [assignment,vote,view] of [
  [{position:"gm",franchiseKey:"A"},true,true],
  [{position:"agm",franchiseKey:"A"},false,true],
  [{position:"captain",franchiseKey:"A",captainSeasonId:"s1",captainDivision:"D1"},true,true],
  [{position:"captain",franchiseKey:"A",captainSeasonId:"s1",captainDivision:"D2"},false,false],
  [{position:"captain",franchiseKey:"A",captainSeasonId:"s2",captainDivision:"D1"},false,false],
  [{position:"captain",franchiseKey:"A"},false,false]
 ]){
  const actor={actorTmidNumber:1,franchiseAssignments:[assignment]};
  assert.equal(canActForFranchise(actor,"A",match),vote);
  assert.equal(canActForFranchise(actor,"B",match),false);
  assert.equal(canScoutDivision(actor,"s1","D1"),view);
  const roster=statisticsRosterScope(actor,{seasonId:"s1",division:"D1",scope:"team"});
  assert.equal(roster.teamAvailable,view);assert.equal(roster.visible("A",2),view);assert.equal(roster.visible("B",3),false);
 }
});
