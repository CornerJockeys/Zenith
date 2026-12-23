// Capacity contract. Transaction controls are separate.
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export function normalizeRosterManagement(v,divisions){
 if(v==null)return null;
 if(!obj(v)||Object.keys(v).some(k=>!["substituteCapacity","suspensionCapacityRelief","transactions","matchCoverage","reinstatement","inactiveRoster"].includes(k))||![true,false,null].includes(v.suspensionCapacityRelief??null))throw Error("invalid_roster_management_policy");
 const caps=v.substituteCapacity??{};
 if(!obj(caps)||Object.entries(caps).some(([d,n])=>!divisions.includes(d)||!(n===null||Number.isSafeInteger(n)&&n>=0&&n<=20)))throw Error("invalid_substitute_capacity");
 const reinstatement=normalizeReinstatementPolicy(v.reinstatement);
 const inactiveRoster=normalizeInactiveRosterPolicy(v.inactiveRoster);
 return {...(reinstatement?{reinstatement}:{}),...(inactiveRoster?{inactiveRoster}:{}),substituteCapacity:Object.fromEntries([...divisions].sort().map(d=>[d,Object.hasOwn(caps,d)?caps[d]:null])),suspensionCapacityRelief:v.suspensionCapacityRelief??null,transactions:normalizeSubstituteTransactions(v.transactions),matchCoverage:normalizeMatchCoverage(v.matchCoverage)};
}

export function normalizeSubstituteTransactions(v){
 if(v==null)return null;
 const keys=["duration","signingWindows","leadershipRoles","staffApprovalRequired","allowSwaps","cooldownSeconds","maxSignings","allowExtensions"];
 if(!obj(v)||Object.keys(v).some(k=>!keys.includes(k))||!["season","week","custom","match"].includes(v.duration)||
 !Array.isArray(v.leadershipRoles)||v.leadershipRoles.some(r=>!["gm","agm","captain"].includes(r))||new Set(v.leadershipRoles).size!==v.leadershipRoles.length||
 typeof v.staffApprovalRequired!=="boolean"||typeof v.allowSwaps!=="boolean"||![null,true,false].includes(v.allowExtensions??null)||
 !(v.cooldownSeconds===null||Number.isSafeInteger(v.cooldownSeconds)&&v.cooldownSeconds>=0&&v.cooldownSeconds<=366*86400)||
 !(v.maxSignings===null||Number.isSafeInteger(v.maxSignings)&&v.maxSignings>=0&&v.maxSignings<=10000))throw Error("invalid_substitute_transaction_policy");
 let windows=null;
 if(v.signingWindows!==null){
  if(!Array.isArray(v.signingWindows)||v.signingWindows.length>50)throw Error("invalid_substitute_signing_windows");
  windows=v.signingWindows.map(w=>{
   if(!obj(w)||Object.keys(w).some(k=>!["startsAt","endsAt"].includes(k))||!Number.isSafeInteger(w.startsAt)||!Number.isSafeInteger(w.endsAt)||w.startsAt<=0||w.endsAt<=w.startsAt)throw Error("invalid_substitute_signing_windows");
   return {startsAt:w.startsAt,endsAt:w.endsAt};
  }).sort((a,b)=>a.startsAt-b.startsAt);
  if(windows.some((w,i)=>i>0&&w.startsAt<windows[i-1].endsAt))throw Error("invalid_substitute_signing_windows");
 }
 return {duration:v.duration,signingWindows:windows,leadershipRoles:[...v.leadershipRoles].sort(),staffApprovalRequired:v.staffApprovalRequired,allowSwaps:v.allowSwaps,allowExtensions:v.allowExtensions??null,cooldownSeconds:v.cooldownSeconds,maxSignings:v.maxSignings};
}

export function normalizeMatchCoverage(v){
 if(v==null)return null;
 if(!obj(v)||Object.keys(v).some(k=>!["allowFullRoster","granularity"].includes(k))||typeof v.allowFullRoster!=="boolean"||!["match","map"].includes(v.granularity))throw Error("invalid_substitute_match_coverage");
 return {allowFullRoster:v.allowFullRoster,granularity:v.granularity};
}

export function normalizeReinstatementPolicy(v){
 if(v==null)return null;
 if(!obj(v)||Object.keys(v).some(k=>!["allowPermanentReplacement","returnMode","graceSeconds"].includes(k))||typeof v.allowPermanentReplacement!=="boolean"||!["automatic_vacancy","staff_reviewed"].includes(v.returnMode)||!(v.graceSeconds===null||Number.isSafeInteger(v.graceSeconds)&&v.graceSeconds>=0&&v.graceSeconds<=366*86400))throw Error("invalid_reinstatement_policy");
 return {allowPermanentReplacement:v.allowPermanentReplacement,returnMode:v.returnMode,graceSeconds:v.graceSeconds};
}

// Explicit season deadline; no implicit middle salary, dates or division caps.
export function normalizeInactiveRosterPolicy(v){
 if(v==null)return null;
 if(!obj(v)||Object.keys(v).length!==1||!Number.isSafeInteger(v.activationEndsAt)||v.activationEndsAt<=0||v.activationEndsAt>253402300799)throw Error("invalid_inactive_roster_policy");
 return {activationEndsAt:v.activationEndsAt};
}
