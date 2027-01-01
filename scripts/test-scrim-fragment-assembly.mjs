import test from "node:test";
import assert from "node:assert/strict";
import {assembleScrimFragments as assemble} from "../backend/api/src/scrim-fragment-assembly.js";
const plan={maps:[{uid:"a",name:"A"},{uid:"b",name:"B"}]};
const round=(endTime,isOnPodium=false,points=3)=>({endTime,isOnPodium,players:[{name:"Player",roundPoints:points}]});
const file=(uid,...rounds)=>({raw:{maps:[{uid,rounds}]}});
test("assembles partial maps and deduplicates identical overlapping rounds",()=>{
 const r=assemble(plan,[file("b",round(4),round(5,true)),file("a",round(2),round(3,true)),file("a",round(1),round(2))]);
 assert.equal(r.status,"assembled");
 assert.deepEqual(r.export.maps.map(m=>m.rounds.map(r=>r.endTime)),[[1,2,3],[4,5]]);
});
test("conflicting observations require review",()=>{
 assert.equal(assemble(plan,[file("a",round(1)),file("a",round(1,false,8))]).code,"fragment_round_conflict");
});
test("missing podium, unknown maps and ambiguous repeated map UIDs fail closed",()=>{
 assert.equal(assemble(plan,[file("a",round(1),round(2,true))]).code,"fragment_map_incomplete");
 assert.equal(assemble(plan,[file("other",round(1))]).code,"fragment_map_unconfirmed");
 assert.equal(assemble({maps:[{uid:"a"},{uid:"a"}]},[file("a",round(1))]).code,"fragment_map_occurrence_ambiguous");
});
test("missing timestamps and multiple podiums require review",()=>{
 assert.equal(assemble(plan,[file("a",{isOnPodium:false,players:[]})]).code,"fragment_round_identity_unconfirmed");
 assert.equal(assemble(plan,[file("a",round(1),round(2,true),round(3,true))]).code,"fragment_map_incomplete");
});
