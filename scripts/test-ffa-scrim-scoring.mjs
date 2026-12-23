import test from "node:test";
import assert from "node:assert/strict";
import {calculateFfaCandidate,normalizeFfaScoringPolicy} from "../backend/api/src/scrim-ffa-scoring.js";
import {previewFfaScrimElo} from "../backend/api/src/scrim-ffa-elo.js";
const ids=[1,2,3,4],plan={sidePolicyVersion:"ffa-slot-order-v1",participants:ids.map((tmidNumber,i)=>({tmidNumber,side:"ABCD"[i]}))};
const rules={method:"ffa_map_placement_v1",dnfTreatment:"zero_only",dnfPenaltyMs:120000,tieTreatment:"average_time_then_review",minimumFinishesPerMap:0};
const validity={rules:{teamSize:1}};
const field=value=>({state:value===null?"missing":"reported",value});
const round=(points,times,roundIndex=0,dnfs=[])=>({roundIndex,players:ids.map((tmidNumber,i)=>{
 const dnf=dnfs.includes(tmidNumber);
 return {tmidNumber,identity:"resolved",roundPoints:field(points[i]),finished:field(!dnf),dnf:field(dnf),reportedFinishTimeMs:field(dnf?null:times[i]),reportedUnfinishedTimeMs:field(dnf?times[i]:null)};
})});
const map=(mapIndex,...rounds)=>({mapIndex,uid:"map"+mapIndex,rounds});
const candidate=(maps,over={})=>calculateFfaCandidate({maps,findings:[]},validity,plan,{...rules,...over});
const order=c=>c.finishOrder?.map(p=>p.tmidNumber);
test("map placement scoring and session aggregation (not total raw points)",()=>{
 const c=candidate([map(0,round([100,2,1,0],[10,20,30,40])),map(1,round([1,100,2,0],[30,10,20,40])),map(2,round([1,2,100,0],[30,20,10,40]))]);
 assert.equal(c.status,"calculated");
 assert.deepEqual(order(c),[2,3,1,4]); // map sums: 2=>5,3=>6,1=>7; finish time not needed
 assert.equal(c.scoringVerified,false);assert.equal(c.competitiveCreditAllowed,false);
});
test("equal map points resolved by average explicit current-run time",()=>{
 const c=candidate([map(0,round([4,3,3,1],[10,23,21,40]),round([4,3,3,1],[11,24,22,41],1))]);
 assert.deepEqual(order(c),[1,3,2,4]);
});
test("equal session placement sums resolved by average time",()=>{
 const c=candidate([map(0,round([4,3,2,1],[11,20,30,40])),map(1,round([3,4,2,1],[21,10,30,40]))]);
 assert.deepEqual(order(c),[2,1,3,4]);
});

test("missing or truly equal tie-break time yields review, never a slot-order winner",()=>{
 for(const times of [[10,null,20,40],[10,20,20,40]]){
  const c=candidate([map(0,round([4,3,3,1],times))]);assert.equal(c.status,"review");assert.equal(c.finishOrder,null);
 }
});
test("DNF uses explicit unfinished time plus configured penalty; never bestTime",()=>{
 const c=candidate([map(0,round([4,3,0,0],[10000,11000,15000,10000],0,[3,4]))]);
 assert.deepEqual(order(c),[1,2,4,3]);assert.equal(c.maps[0].rounds[0].players[2].adjustedTimeMs,135000);
 const missing=candidate([map(0,round([4,3,0,0],[10000,11000,null,10000],0,[3,4]))]);assert.equal(missing.status,"review");
 assert.throws(()=>normalizeFfaScoringPolicy({...rules,dnfPenaltyMs:120001}),/invalid_scrim_scoring_policy/);
});
test("duplicate field and malformed finish facts fail closed",()=>{
 const r=round([4,3,2,1],[10,20,30,40]);r.players[3]=r.players[2];
 assert.equal(candidate([map(0,r)]).finishOrder,null);
});
test("Elo preview applies one sample per scrim and weights unexpected results; rejects review and clamps scale",()=>{
 const c=candidate([map(0,round([4,3,2,1],[10,20,30,40]))]);
 const p={method:"ffa_pairwise_scrim_v1",kBase:30,kBonus:50,kDecay:0.1,denominator:400};
 const states=(ratings,count=0)=>ids.map((tmidNumber,i)=>({tmidNumber,rating:ratings[i],scrimsPlayed:count}));
 const upset=previewFfaScrimElo(p,states([700,1500,1600,1700]),c),expected=previewFfaScrimElo(p,states([1700,700,800,900]),c);
 assert.ok(upset.updates[0].ratingDelta>expected.updates[0].ratingDelta);
 assert.ok(upset.updates.every(x=>x.newScrimsPlayed===1));
 assert.equal(upset.competitiveCreditAllowed,false);
 assert.ok(previewFfaScrimElo(p,states([700,1500,1600,1700],100),c).updates[0].ratingDelta<upset.updates[0].ratingDelta);
 const bounds=previewFfaScrimElo(p,states([2000,1000,1000,0]),c);assert.equal(bounds.updates[0].newRating,2000);assert.equal(bounds.updates[3].newRating,0);
 assert.throws(()=>previewFfaScrimElo(p,states([700,1500,1600,1700]),{...c,status:"review"}),/candidate_unconfirmed/);
});
