// Explicit candidate accounting policy, no adopted caps or live enforcement defaults.
import {salaryToHalfUnits} from "./player-salary.js";
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const exact=(x,keys)=>obj(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const fail=()=>{throw Error("invalid_salary_cap_policy")};
function units(x){try{return salaryToHalfUnits(x);}catch{fail();}}
export function normalizeSalaryCapPolicy(input,divisions){
 if(input==null)return null;
 if(!exact(input,["divisions"])||!obj(input.divisions)||Object.keys(input.divisions).some(k=>!divisions.includes(k)))fail();
 const result={};
 for(const division of [...divisions].sort()){
  const rule=Object.hasOwn(input.divisions,division)?input.divisions[division]:null;
  if(rule===null){Object.defineProperty(result,division,{value:null,enumerable:true});continue;}
  if(!exact(rule,["cap","activeTreatment","substituteTreatment","substituteAllowance","displacedTreatment",...(Object.hasOwn(rule,"enforcement")?["enforcement"]:[]),...(Object.hasOwn(rule,"matchWeekBasis")?["matchWeekBasis"]:[])])||
    (Object.hasOwn(rule,"enforcement")&&!["assessment_only","roster_transactions"].includes(rule.enforcement))||
    (Object.hasOwn(rule,"matchWeekBasis")&&!["fixture_week","scheduled_week"].includes(rule.matchWeekBasis))||
    rule.activeTreatment!=="count_designated"||
    !["count_designated","separate_allowance","exempt"].includes(rule.substituteTreatment)||
    !["count_designated","exempt"].includes(rule.displacedTreatment)||
    (rule.substituteTreatment==="separate_allowance"?rule.substituteAllowance==null:rule.substituteAllowance!==null))fail();
  Object.defineProperty(result,division,{enumerable:true,value:{cap:units(rule.cap)/2,activeTreatment:rule.activeTreatment,substituteTreatment:rule.substituteTreatment,substituteAllowance:rule.substituteAllowance===null?null:units(rule.substituteAllowance)/2,displacedTreatment:rule.displacedTreatment,...(Object.hasOwn(rule,"enforcement")?{enforcement:rule.enforcement}:{}),...(Object.hasOwn(rule,"matchWeekBasis")?{matchWeekBasis:rule.matchWeekBasis}:{})}});
 }
 return {divisions:result};
}
