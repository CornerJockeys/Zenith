import test from "node:test";
import assert from "node:assert/strict";
import { adaptRecorderSession } from "../backend/api/src/recorder-session-adapter.js";
import { parseMatchExport } from "../backend/api/src/match-export-parser.js";
const exportData={schemaVersion:1,source:{plugin:"TM League PROD"},
 session:{sessionKey:"room|1",createdAt:1,serverLogin:"room",gameMode:"Cup"},
 maps:[{uid:"uid-1",name:"Map",rounds:[{roundKey:"round-1",finalizedAt:20,
 integrity:{complete:true},pointsLimit:120,pointsRepartition:[10,6,4,3],
 players:[
  {accountId:"nadeo-a",login:"a",name:"Alpha",teamNum:1,finished:true,finishTimeMs:53000,finishPosition:2,roundPoints:6,totalPoints:6,cpTimesMs:[10000,53000],respawns:{count:1,timesMs:[18000]}},
  {accountId:"nadeo-b",login:"b",name:"Bravo",teamNum:2,finished:true,finishTimeMs:52000,finishPosition:1,roundPoints:10,totalPoints:10,cpTimesMs:[11000,52000],respawns:{count:0,timesMs:[]}},
 ]}]}]};
test("recorder adapter preserves explicit placement and Trackmania account IDs",()=>{
 const adapted=adaptRecorderSession(exportData);
 const parsed=parseMatchExport(adapted,{expectedParticipants:2});
 const players=parsed.maps[0].rounds[0].players;
 assert.equal(parsed.gameMode,"Cup");
 assert.equal(players.find(p=>p.name==="Bravo").finishPosition,1);
 assert.equal(players.find(p=>p.name==="Alpha").finishPosition,2);
 assert.equal(players.find(p=>p.name==="Alpha").accountId,"nadeo-a");
 assert.equal(players.find(p=>p.name==="Alpha").respawns,1);
});
test("recorder adapter refuses missing rounds and reports incomplete capture",()=>{
 const incomplete=structuredClone(exportData);
 incomplete.maps[0].rounds[0].integrity.complete=false;
 assert.equal(adaptRecorderSession(incomplete).warnings[0].code,"recorder_round_incomplete");
 incomplete.maps[0].rounds[0].players=null;
 assert.throws(()=>adaptRecorderSession(incomplete),/invalid_recorder_round/);
});
