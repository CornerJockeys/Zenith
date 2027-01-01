// Assemble structured exports only within one submitter's evidence set.
// A timestamp identifies an observed round within a map. Conflicting observations
// require review; they never overwrite each other or create additional points.
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const stable=x=>Array.isArray(x)?x.map(stable):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const signature=x=>JSON.stringify(stable(x));
const positive=x=>Number.isSafeInteger(x)&&x>0;
export function assembleScrimFragments(plan,fragments){
 const unavailable=code=>({status:"review",code,export:null});
 if(!Array.isArray(plan?.maps)||!plan.maps.length||plan.maps.length>32||
 !Array.isArray(fragments)||!fragments.length||fragments.length>32)return unavailable("fragment_scope_invalid");
 const indices=new Map();
 for(const [index,map] of plan.maps.entries()){
  if(typeof map.uid!=="string"||indices.has(map.uid))return unavailable("fragment_map_occurrence_ambiguous");
  indices.set(map.uid,index);
 }
 const maps=plan.maps.map(m=>({uid:m.uid,name:m.name,rounds:new Map()}));
 let observations=0;
 for(const fragment of fragments){
  const raw=fragment.raw;
  if(!object(raw)||raw.source==="zenith-recorder"||!Array.isArray(raw.maps)||!raw.maps.length)return unavailable("fragment_format_unavailable");
  for(const map of raw.maps){
   if(!object(map)||!indices.has(map.uid)||!Array.isArray(map.rounds)||!map.rounds.length)return unavailable("fragment_map_unconfirmed");
   const target=maps[indices.get(map.uid)].rounds;
   for(const round of map.rounds){
    if(++observations>1024||!object(round)||!positive(round.endTime)||typeof round.isOnPodium!=="boolean"||!Array.isArray(round.players)||round.players.length>128)return unavailable("fragment_round_identity_unconfirmed");
    const previous=target.get(round.endTime);
    if(previous&&signature(previous)!==signature(round))return unavailable("fragment_round_conflict");
    target.set(round.endTime,round);
   }
  }
 }
 let rounds=0,rows=0;
 const output=[];
 for(const m of maps){
  const ordered=[...m.rounds.values()].sort((a,b)=>a.endTime-b.endTime);
  rounds+=ordered.length;rows+=ordered.reduce((n,r)=>n+r.players.length,0);
  if(rounds>512||rows>8192)return unavailable("fragment_limit_exceeded");
  if(!ordered.length||ordered.filter(r=>r.isOnPodium).length!==1||!ordered.at(-1)?.isOnPodium||!ordered.some(r=>!r.isOnPodium))return unavailable("fragment_map_incomplete");
  output.push({uid:m.uid,name:m.name,rounds:ordered});
 }
 return {status:"assembled",code:null,export:{maps:output}};
}
