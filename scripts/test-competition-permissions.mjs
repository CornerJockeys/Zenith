import test from "node:test";
import assert from "node:assert/strict";
import {normalizePlayoffPolicy} from "../backend/api/src/playoff-policy.js";
import {calculatePlayoffQualification,combineCalculatedPermissions} from "../backend/api/src/competition-permissions.js";
const policy={minimumPlayedMatches:3,qualifyingStage:"regular",playoffStages:["playoffs"]};
const players=[{tmid_number:1},{tmid_number:2},{tmid_number:7}];
const allocation=(eventId,kind,ids)=>({eventId,allocation:{kind,players:ids.map(tmidNumber=>({tmidNumber}))}});
test("playoff threshold is explicit and personal participation excludes NCP charges and replacement history",()=>{
 assert.equal(normalizePlayoffPolicy(null),null);
 assert.deepEqual(normalizePlayoffPolicy(policy),policy);
 assert.throws(()=>normalizePlayoffPolicy({...policy,playoffStages:["regular"]}),/invalid_playoff_policy/);
 const allocations=[allocation(1,"played",[1,2]),allocation(2,"played",[1,2]),allocation(3,"played",[1]),allocation(4,"ncp_charge",[2,7])];
 const args={players,allocations,policy,complete:true};
 assert.deepEqual(calculatePlayoffQualification(args),[{tmidNumber:1,playedMatches:3,qualified:true},{tmidNumber:2,playedMatches:2,qualified:false},{tmidNumber:7,playedMatches:0,qualified:false}]);
 assert.ok(calculatePlayoffQualification({...args,complete:false}).every(x=>x.qualified===null));
 assert.ok(calculatePlayoffQualification({...args,allocations:[...allocations,allocations[0]]}).every(x=>x.qualified===null));
});
test("calculated permission cannot override staff denial or missing personal review",()=>{
 const c={eligibilityEnabled:true,usageEnabled:true,playoffEnabled:true,rows:[{tmidNumber:1,eligible:true,usageAllowed:true,playoffQualified:false}]};
 assert.deepEqual(combineCalculatedPermissions({eligible:true,usageAllowed:true},c,1),{eligible:false,usageAllowed:true});
 assert.deepEqual(combineCalculatedPermissions(null,c,1),{eligible:false,usageAllowed:null});
 assert.deepEqual(combineCalculatedPermissions({eligible:false,usageAllowed:false},null,1),{eligible:false,usageAllowed:false});
 const ready={...c,rows:[{...c.rows[0],playoffQualified:true}]};
 assert.deepEqual(combineCalculatedPermissions({eligible:true,usageAllowed:true},ready,1),{eligible:true,usageAllowed:true});
 assert.deepEqual(combineCalculatedPermissions({eligible:true,usageAllowed:true},ready,7),{eligible:null,usageAllowed:null});
});
