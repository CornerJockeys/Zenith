import test from "node:test";
import assert from "node:assert/strict";
import { parseMatchExport } from "../backend/api/src/match-export-parser.js";
test("parser ranks finishers by bestTime, not points or input order",()=>{
 const input={maps:[{uid:"map",rounds:[
 {isOnPodium:false,players:[
  {name:"second",finished:true,bestTime:54000,roundPoints:10,points:10},
  {name:"first",finished:true,bestTime:52000,roundPoints:6,points:6},
  {name:"dnf",finished:false,bestTime:-1,roundPoints:0,points:0,cpTimes:[10000]},
 ]},
 {isOnPodium:true,players:[]},
 ]}]};
 const parsed=parseMatchExport(input,{expectedParticipants:3});
 const players=parsed.maps[0].rounds[0].players;
 assert.equal(players.find(x=>x.name==="first").finishPosition,1);
 assert.equal(players.find(x=>x.name==="second").finishPosition,2);
 assert.equal(players.find(x=>x.name==="dnf").finishPosition,null);
 assert.equal(players.find(x=>x.name==="first").finishTimeMs,52000);
});
test("identical finish times retain tied place with ambiguity",()=>{
 const p=[{name:"a",finished:true,bestTime:50000,roundPoints:10},{name:"b",finished:true,bestTime:50000,roundPoints:6}];
 const parsed=parseMatchExport({maps:[{uid:"map",rounds:[{players:p},{isOnPodium:true,players:[]}]}]},{expectedParticipants:2});
 const racers=parsed.maps[0].rounds[0].players;
 assert.ok(racers.every(x=>x.finishPosition===1&&x.finishPositionTied===true));
});
