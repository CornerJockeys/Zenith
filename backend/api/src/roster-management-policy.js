// Capacity contract. Transaction controls are separate.
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export function normalizeRosterManagement(v,divisions){
 if(v==null)return null;
 if(!obj(v)||Object.keys(v).some(k=>!["substituteCapacity","suspensionCapacityRelief"].includes(k))||![true,false,null].includes(v.suspensionCapacityRelief??null))throw Error("invalid_roster_management_policy");
 const caps=v.substituteCapacity??{};
 if(!obj(caps)||Object.entries(caps).some(([d,n])=>!divisions.includes(d)||!(n===null||Number.isSafeInteger(n)&&n>=0&&n<=20)))throw Error("invalid_substitute_capacity");
 return {substituteCapacity:Object.fromEntries([...divisions].sort().map(d=>[d,Object.hasOwn(caps,d)?caps[d]:null])),suspensionCapacityRelief:v.suspensionCapacityRelief??null};
}
