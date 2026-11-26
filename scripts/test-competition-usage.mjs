import test from "node:test";
import assert from "node:assert/strict";
import {normalizeUsagePolicy} from "../backend/api/src/usage-policy.js";
import {buildSlotUsageLineage,normalizeUsageAllocation,calculateUsageLedger} from "../backend/api/src/competition-usage.js";
const policy=(revision,effectiveAt,mode,ncpUsage="reviewed_slots")=>({revision,effectiveAt,policy:{divisions:["ML"],slotInheritance:{usage:mode},usage:{unit:"match",limits:{ML:{regular:2}},ncpUsage}}});
const group=(franchiseKey,ids)=>({division:"ML",franchiseKey,slots:ids.map((id,i)=>({slotKey:"ABC"[i],membershipId:id===null?null:"m"+id})),players:ids.flatMap((id,i)=>id===null?[]:[{tmidNumber:id,membershipId:"m"+id,slotKey:"ABC"[i]}])});
const roster=(revision,effectiveAt,policyRevision,ids)=>({revision,effectiveAt,policyRevision,roster:{groups:[group("h",ids),group("a",[4,5,6])]}});
const event=(eventId,time,sourceKind="publication")=>({leagueId:"Z",eventId,matchId:"m"+eventId,sourceKind,scope:{origin:"at_source",seasonId:"s",fixtureDivision:"ML",stage:"regular",homeTeamKey:"h",awayTeamKey:"a",scheduledStartAt:time}});
const review=(e,p,r,ids)=>({eventId:e.eventId,policyRevision:p.revision,rosterRevision:r.revision,allocation:normalizeUsageAllocation(e,p,r,ids)});
function fixture(mode){
 const p1=policy(1,100,"inherit_slot"),p2=policy(2,200,mode);
 const r1=roster(1,100,1,[1,2,3]),vacant=roster(2,150,1,[null,2,3]),r2=roster(3,200,2,[7,2,3]);
 const e1=event(1,120),e2=event(2,220,"ncp");
 const v1=review(e1,p1,r1,[1,2,4,5]),v2=review(e2,p2,r2,[7]);
 return {leagueId:"Z",seasonId:"s",division:"ML",stage:"regular",asOf:230,policies:[p1,p2],rosters:[r1,vacant,r2],events:[e1,e2],reviews:[v1,v2],coverageComplete:true};
}
const a=x=>x.slots.find(s=>s.franchiseKey==="h"&&s.slotKey==="A");
test("explicit usage rule validation and no default cap",()=>{
 assert.equal(normalizeUsagePolicy(null,["ML"]),null);
 assert.deepEqual(normalizeUsagePolicy({unit:"match",limits:{ML:{regular:2}},ncpUsage:"reviewed_slots"},["ML"]),{unit:"match",limits:{ML:{regular:2}},ncpUsage:"reviewed_slots"});
 for(const v of [{unit:"map",limits:{ML:{regular:2}}},{unit:"match",limits:{CL:{regular:2}}},{unit:"match",limits:{ML:{regular:-1}}}])assert.throws(()=>normalizeUsagePolicy(v,["ML"]),/invalid_usage_policy/);
});
test("same slot retains charges or starts new usage epoch independently of personal participation",()=>{
 const inherit=calculateUsageLedger(fixture("inherit_slot")),fresh=calculateUsageLedger(fixture("fresh"));
 assert.equal(inherit.complete,true);assert.equal(a(inherit).tmidNumber,7);assert.equal(a(inherit).remaining,0);assert.equal(a(inherit).usageAllowed,false);
 assert.equal(fresh.complete,true);assert.equal(a(fresh).slotKey,"A");assert.equal(a(fresh).observedLifetimeCharges,2);assert.equal(a(fresh).observedCurrentEpochCharges,1);assert.equal(a(fresh).remaining,1);
 assert.deepEqual(inherit.players,fresh.players);
 assert.deepEqual(fresh.players.find(p=>p.tmidNumber===1),{tmidNumber:1,playedMatches:1,ncpCharges:0});
 assert.deepEqual(fresh.players.find(p=>p.tmidNumber===7),{tmidNumber:7,playedMatches:0,ncpCharges:1});
 const unknown=calculateUsageLedger(fixture(null));assert.equal(unknown.complete,false);assert.equal(a(unknown).remaining,null);
});
test("vacancy retains the same occupant lineage; a new key or omitted group never grants fresh allowance",()=>{
 const f=fixture("fresh");
 const vacant=calculateUsageLedger({...f,asOf:160});assert.equal(a(vacant).tmidNumber,null);assert.equal(a(vacant).remaining,1);assert.equal(a(vacant).usageAllowed,null);
 const returned=roster(3,200,2,[1,2,3]);
 const line=buildSlotUsageLineage({division:"ML",franchiseKey:"h",rosters:[...f.rosters.slice(0,2),returned],policies:f.policies,asOf:230});
 assert.equal(line.slots[0].epoch,1);
 const moved=structuredClone(f.rosters);moved[2].roster.groups[0].slots[0].slotKey="D";moved[2].roster.groups[0].players[0].slotKey="D";
 const unknown=calculateUsageLedger({...f,rosters:moved});assert.equal(unknown.complete,false);assert.ok(unknown.slots.every(s=>s.remaining===null));
});
test("unreviewed or duplicate sources fail closed, NCP allocation is never a raced match",()=>{
 const f=fixture("inherit_slot");
 assert.equal(calculateUsageLedger({...f,reviews:f.reviews.slice(0,1)}).complete,false);
 assert.equal(calculateUsageLedger({...f,events:[...f.events,f.events[0]]}).complete,false);
 assert.equal(calculateUsageLedger({...f,coverageComplete:false}).complete,false);
 assert.throws(()=>normalizeUsageAllocation(f.events[0],f.policies[0],f.rosters[0],[1,4]),/usage_played_field_unconfirmed/);
 assert.throws(()=>normalizeUsageAllocation(f.events[0],f.policies[0],f.rosters[0],[1,2,4,99]),/usage_participant_not_rostered/);
 const no=policy(2,200,"inherit_slot","none");
 assert.deepEqual(normalizeUsageAllocation(f.events[1],no,f.rosters[2],[]).players,[]);
 assert.throws(()=>normalizeUsageAllocation(f.events[1],no,f.rosters[2],[7]),/ncp_usage_unconfigured/);
});
