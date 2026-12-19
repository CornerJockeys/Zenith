// Explicit candidate match-unit allowance policy; no league defaults.
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const key=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(v)&&!["__proto__","constructor","prototype"].includes(v);
export function normalizeUsagePolicy(value,divisions){
 if(value==null)return null;
 if(!obj(value)||Object.keys(value).some(k=>!["unit","limits","ncpUsage"].includes(k))||value.unit!=="match"||
 !obj(value.limits)||!Object.keys(value.limits).length||
 ![null,"none","reviewed_slots"].includes(value.ncpUsage??null))throw Error("invalid_usage_policy");
 const limits={};
 for(const [division,stages] of Object.entries(value.limits)){
  if(!divisions.includes(division)||!obj(stages)||!Object.keys(stages).length)throw Error("invalid_usage_policy");
  limits[division]={};
  for(const [stage,cap] of Object.entries(stages)){
   if(!key(stage)||!Number.isSafeInteger(cap)||cap<0||cap>10000)throw Error("invalid_usage_policy");
   limits[division][stage]=cap;
  }
 }
 return {unit:"match",limits,ncpUsage:value.ncpUsage??null};
}
