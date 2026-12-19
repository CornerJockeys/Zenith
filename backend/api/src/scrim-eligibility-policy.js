const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const exact=(x,fields)=>obj(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const fail=()=>{throw Error("invalid_scrim_eligibility_policy")};
// Candidate personal accumulation only. Existing reviewed eligibility remains authoritative.
export function normalizeScrimEligibilityPreview(input,divisions){
 if(input==null)return null;
 if(!exact(input,["divisions"])||!obj(input.divisions)||Object.keys(input.divisions).some(k=>!divisions.includes(k)))fail();
 const result={};
 for(const division of [...divisions].sort()){
  const rule=Object.hasOwn(input.divisions,division)?input.divisions[division]:null;
  if(rule===null){Object.defineProperty(result,division,{enumerable:true,value:null});continue;}
  if(!exact(rule,["method","requiredPoints","validDays","queues"])||rule.method!=="personal_rolling_calendar_days"||
   !int(rule.requiredPoints,1,1000000000)||!int(rule.validDays,1,366)||!Array.isArray(rule.queues)||!rule.queues.length||rule.queues.length>32)fail();
  const seen=new Set(),queues=rule.queues.map(q=>{
   if(!exact(q,["queueKey","kind"])||!key(q.queueKey)||!["competitive","casual"].includes(q.kind))fail();
   const k=JSON.stringify([q.queueKey,q.kind]);if(seen.has(k))fail();seen.add(k);return {queueKey:q.queueKey,kind:q.kind};
  }).sort((a,b)=>a.queueKey.localeCompare(b.queueKey)||a.kind.localeCompare(b.kind));
  Object.defineProperty(result,division,{enumerable:true,value:{method:rule.method,requiredPoints:rule.requiredPoints,validDays:rule.validDays,queues}});
 }
 return {divisions:result};
}
