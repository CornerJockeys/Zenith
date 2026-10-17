import test from "node:test";
import assert from "node:assert/strict";
import { parseMatchExport } from "../backend/api/src/match-export-parser.js";

const player=(name,team,finished,roundPoints=0,cpTimes=[0])=>({name,team,finished,dnf:!finished,roundPoints,cpTimes,nbRespawns:0});
test("3v3 filters majority-nonfinish warmups and omits spectators from scoring rounds",()=>{
 const rows=[player("a",1,true,6,[0,800]),player("b",1,true,5,[0,900]),player("c",1,true,4,[0,1000]),
             player("d",2,true,3,[0,1100]),player("e",2,true,2,[0,1200]),player("f",2,true,1,[0,1300]),
             player("spec",2,false,0,[0])];
 const data={name:"fixture",maps:[{uid:"m",rounds:[
   {players:rows.map(p=>({...p,finished:false,roundPoints:0,cpTimes:[0]}))},
   {players:[...rows.slice(0,3),...rows.slice(3).map(p=>({...p,finished:false,roundPoints:0}))]},
   {players:rows},
   {isOnPodium:true,teamScores:[0,5,4],players:[{name:"a",login:"login-a",team:1,points:6}]}
 ]}]};
 const result=parseMatchExport(data,{teamSize:3,teamCount:2});
 const map=result.maps[0];
 assert.equal(map.expectedParticipants,6);
 assert.equal(map.warmupRoundCount,2);
 assert.equal(map.scoringRoundCount,1);
 assert.equal(map.rawRoundCount,4);
 assert.deepEqual(map.rounds.map(r=>r.kind),["warmup","warmup","scoring","podium"]);
 assert.equal(map.rounds[2].players.length,6);
 assert.equal(map.spectators.length,1);
 assert.equal(map.spectators[0].name,"spec");
 assert.equal(map.finalPodium[0].login,"login-a");
 assert.equal(map.rounds[2].players[0].checkpointSpeeds,null);
});
test("DNF with checkpoint progress counts as a participant in scoring rounds",()=>{
 const players=[player("winner",1,true,1,[0,100]),player("second",1,true,1,[0,105]),player("dnf",2,false,0,[0,90]),player("spectator",2,false,0,[0])];
 const r=parseMatchExport({maps:[{uid:"m",rounds:[{players}]}]},{expectedParticipants:3});
 assert.deepEqual(r.maps[0].participants.map(p=>p.name),["winner","second","dnf"]);
 assert.deepEqual(r.maps[0].spectators.map(p=>p.name),["spectator"]);
});
test("supports 1v1 and optional recorder checkpoint speed",()=>{
 const r=parseMatchExport({maps:[{uid:"m",rounds:[{players:[
  {...player("a",1,true,1),checkpointSpeeds:[120.5,180]},
  player("b",2,true,0)
 ]}]}]},{teamSize:1,mode:"event"});
 assert.equal(r.maps[0].expectedParticipants,2);
 assert.equal(r.maps[0].scoringRoundCount,1);
 assert.deepEqual(r.maps[0].rounds[0].players[0].checkpointSpeeds,[120.5,180]);
 assert.equal(r.gameMode,"event");
});
test("no inferred expected field leaves a review warning for all-DNF maps",()=>{
 const r=parseMatchExport({maps:[{uid:"m",rounds:[{players:[player("a",1,false)]}]}]});
 assert.equal(r.maps[0].scoringRoundCount,0);
 assert.ok(r.maps[0].warnings.includes("expected_participants_unknown"));
});
test("rejects malformed exports and unsafe participant counts",()=>{
 assert.throws(()=>parseMatchExport({maps:"bad"}),/invalid_match_export/);
 assert.throws(()=>parseMatchExport({maps:[{rounds:[]}]},{expectedParticipants:0}),/invalid_expected_participants/);
});

test("four DNFs after three maps are competitive, not warmup",()=>{
 const full=Array.from({length:6},(_,i)=>player("p"+i,i<3?1:2,true,6-i,[0,100+i]));
 const bad=full.map((p,i)=>i<2?p:{...p,finished:false,dnf:true,roundPoints:0,cpTimes:[0,90+i]});
 const maps=[
  {uid:"first",rounds:[{players:full.map(p=>({...p,finished:false,dnf:true,roundPoints:0}))},{players:full}]},
  {uid:"second",rounds:[{players:full}]},
  {uid:"third",rounds:[{players:full}]},
  {uid:"fourth",rounds:[{players:bad}]}
 ];
 const parsed=parseMatchExport({maps},{expectedParticipants:6});
 assert.deepEqual(parsed.maps.map(m=>m.rounds.map(r=>r.kind)),[
  ["warmup","scoring"],["scoring"],["scoring"],["scoring"]
 ]);
 assert.equal(parsed.maps[3].rounds[0].finishers,2);
 assert.equal(parsed.maps[3].rounds[0].players.length,6);
});
test("a DNF-heavy round immediately after the first competitive round stays competitive",()=>{
 const full=[player("a",1,true,1),player("b",2,true,1)];
 const result=parseMatchExport({maps:[{rounds:[
  {players:full},
  {players:full.map((p,i)=>({...p,finished:i===0,roundPoints:i===0?1:0}))}
 ]}]},{expectedParticipants:2});
 assert.deepEqual(result.maps[0].rounds.map(r=>r.kind),["scoring","scoring"]);
});
