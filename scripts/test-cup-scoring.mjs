import test from "node:test";
import assert from "node:assert/strict";
import { verifyCupScoring } from "../backend/api/src/cup-scoring.js";
const config={finalistThreshold:20,pointsDistribution:"10,6,4,3",finishTimeout:20,winnersRequired:1};
const r=(index,a,b)=>({kind:"scoring",roundIndex:index,players:[
 {name:"a",finished:true,finishPosition:1,roundPoints:a[0],cumulativePoints:a[1]},
 {name:"b",finished:true,finishPosition:2,roundPoints:b[0],cumulativePoints:b[1]},
]});
const check=rounds=>verifyCupScoring({maps:[{rounds}]},config);
test("Cup winner must enter round with finalist threshold already reached",()=>{
 const report=check([r(0,[10,10],[6,6]),r(1,[10,20],[6,12]),r(2,[10,30],[6,18])]);
 assert.equal(report.maps[0].winners.length,1);
 assert.equal(report.maps[0].winners[0],"a");
 assert.equal(report.findings.some(f=>f.code==="cup_winner_not_confirmed"),false);
});
test("reaching finalist threshold in a race does not itself win Cup",()=>{
 const report=check([r(0,[10,10],[6,6]),r(1,[10,20],[6,12])]);
 assert.equal(report.maps[0].winners.length,0);
 assert.ok(report.findings.some(f=>f.code==="cup_winner_not_confirmed"));
});
test("a cumulative scoring mismatch blocks verification",()=>{
 const report=check([r(0,[10,10],[6,6]),r(1,[10,99],[6,12])]);
 assert.ok(report.findings.some(f=>f.code==="cup_cumulative_points_mismatch"&&f.severity==="block"));
});
test("incorrect placement award blocks verification",()=>{
 const report=check([r(0,[12,12],[6,6])]);
 assert.ok(report.findings.some(f=>f.code==="cup_points_distribution_mismatch"&&f.severity==="block"));
});
test("variable scoring rounds need no lap configuration",()=>{
 const report=check([r(0,[10,10],[6,6])]);
 assert.equal(report.maps[0].roundsChecked,1);
 assert.ok(report.findings.some(f=>f.code==="cup_winner_not_confirmed"));
});
test("two required finalists cannot be declared from one winner",()=>{
 const report=verifyCupScoring({maps:[{rounds:[r(0,[10,10],[6,6]),r(1,[10,20],[6,12]),r(2,[10,30],[6,18])]}]},{...config,winnersRequired:2});
 assert.ok(report.findings.some(f=>f.code==="cup_winner_not_confirmed"&&f.required===2));
});

test("higher points cannot substitute for recorded first-place finish",()=>{
 const rounds=[r(0,[10,10],[6,6]),r(1,[10,20],[6,12]),r(2,[10,30],[6,18])];
 rounds[2].players[0].finishPosition=2;
 rounds[2].players[1].finishPosition=1;
 const report=check(rounds);
 assert.equal(report.maps[0].winners.length,0);
 assert.ok(report.findings.some(f=>f.code==="cup_winner_not_confirmed"));
});
test("missing finish placement requires human review",()=>{
 const rounds=[r(0,[10,10],[6,6])];
 delete rounds[0].players[0].finishPosition;
 const report=check(rounds);
 assert.ok(report.findings.some(f=>f.code==="cup_finishing_order_unverified"));
});
