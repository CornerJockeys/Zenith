// Pure rating calculations, adapted from reference/elo/testelo.
// No persistence, no live result adapter, no default production policy.
// Finish positions must be supplied by an independently validated result.
const fail=code=>{throw Error(code)};
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const num=(n,min,max)=>typeof n==="number"&&Number.isFinite(n)&&n>=min&&n<=max;
const MAX_RATING=1000000000,MAX_ROUNDS=512;
const fields=["method","initialRating","provisionalRounds","kBase","kBonus","kDecay","denominator","teammateWeight","normalizeByLobbySize"];
export function normalizeEloPolicy(value){
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==fields.length||Object.keys(value).some(k=>!fields.includes(k))||
 value.method!=="equal_interval_v1"||!int(value.initialRating,-MAX_RATING,MAX_RATING)||!int(value.provisionalRounds,0,1000000)||
 !num(value.kBase,0,10000)||!num(value.kBonus,0,10000)||value.kBase+value.kBonus<=0||
 !num(value.kDecay,0,100)||!num(value.denominator,1,1000000)||!num(value.teammateWeight,0,1)||
 typeof value.normalizeByLobbySize!=="boolean")fail("invalid_elo_policy");
 return Object.fromEntries(fields.map(k=>[k,value[k]]));
}
const isProvisional=(rounds,policy)=>rounds<policy.provisionalRounds;
export function seedEloState(tmidNumber,inputPolicy){
 const policy=normalizeEloPolicy(inputPolicy);
 if(!int(tmidNumber,1,Number.MAX_SAFE_INTEGER))fail("invalid_elo_player");
 return {tmidNumber,rating:policy.initialRating,roundsPlayed:0,provisional:isProvisional(0,policy)};
}
function validateState(value){
 if(!value||!int(value.tmidNumber,1,Number.MAX_SAFE_INTEGER)||!int(value.rating,-MAX_RATING,MAX_RATING)||!int(value.roundsPlayed,0,Number.MAX_SAFE_INTEGER-1))fail("invalid_elo_player_state");
 return {tmidNumber:value.tmidNumber,rating:value.rating,roundsPlayed:value.roundsPlayed};
}
export function calculateEloRound(inputPolicy,states,finishOrder){
 const policy=normalizeEloPolicy(inputPolicy);
 if(!Array.isArray(states)||states.length<2||states.length>64||!Array.isArray(finishOrder)||finishOrder.length!==states.length)fail("invalid_elo_field");
 const ordered=states.map(validateState).sort((a,b)=>a.tmidNumber-b.tmidNumber);
 const n=ordered.length,ids=new Set(ordered.map(x=>x.tmidNumber));
 if(ids.size!==n)fail("invalid_elo_field");
 const byId=new Map(),positions=new Set();
 for(const racer of finishOrder){
  if(!racer||!ids.has(racer.tmidNumber)||byId.has(racer.tmidNumber)||!int(racer.position,1,n)||positions.has(racer.position)||!["A","B"].includes(racer.side))fail("invalid_elo_finish_order");
  positions.add(racer.position);byId.set(racer.tmidNumber,{position:racer.position,side:racer.side});
 }
 if(n%2!==0||[...byId.values()].filter(x=>x.side==="A").length!==n/2)fail("invalid_elo_sides");
 // Each driver's expected value is based on the SAME pre-round snapshot.
 // Preserve reference equal-interval actual score, not standard pairwise W/L.
 const updates=ordered.map(p=>{
  const f=byId.get(p.tmidNumber),actual=(n-f.position)/(n-1),k=policy.kBase+policy.kBonus*Math.exp(-policy.kDecay*p.roundsPlayed);
  let rawDelta=0;
  for(const o of ordered){
   if(o.tmidNumber===p.tmidNumber)continue;
   const expected=1/(1+Math.pow(10,(o.rating-p.rating)/policy.denominator));
   const weight=byId.get(o.tmidNumber).side===f.side?policy.teammateWeight:1;
   rawDelta+=k*(actual-expected)*weight;
  }
  if(policy.normalizeByLobbySize)rawDelta/=n-1;
  const rating=Math.round(p.rating+rawDelta);
  if(!int(rating,-MAX_RATING,MAX_RATING)||!Number.isFinite(rawDelta))fail("elo_rating_out_of_bounds");
  const roundsPlayed=p.roundsPlayed+1;
  return {tmidNumber:p.tmidNumber,side:f.side,position:f.position,actualScore:actual,kFactor:k,oldRating:p.rating,newRating:rating,rawDelta,ratingDelta:rating-p.rating,oldRoundsPlayed:p.roundsPlayed,newRoundsPlayed:roundsPlayed,oldProvisional:isProvisional(p.roundsPlayed,policy),newProvisional:isProvisional(roundsPlayed,policy)};
 });
 return {schema:"zenith.elo-round.v1",policy,updates,totalRatingDelta:updates.reduce((n,p)=>n+p.ratingDelta,0)};
}
// Caller supplies explicit starting states and ordered, complete finish facts.
// Never infer rank from bestTime, points, DNF flags, or an absent history.
// This helper is a simulation only; it cannot grant competitive credit.
export function simulateEloRounds(inputPolicy,states,rounds){
 const policy=normalizeEloPolicy(inputPolicy);
 if(!Array.isArray(states)||states.length<2||states.length>64||!Array.isArray(rounds)||rounds.length<1||rounds.length>MAX_ROUNDS)fail("invalid_elo_round_sequence");
 let current=states.map(validateState).sort((a,b)=>a.tmidNumber-b.tmidNumber);
 if(new Set(current.map(p=>p.tmidNumber)).size!==current.length)fail("invalid_elo_field");
 const initial=current.map(p=>({...p,provisional:isProvisional(p.roundsPlayed,policy)})),history=[];
 let prevMap=-1,prevRound=-1;
 for(const round of rounds){
  if(!round||!int(round.mapIndex,0,31)||!int(round.roundIndex,0,511)||round.mapIndex<prevMap||round.mapIndex===prevMap&&round.roundIndex<=prevRound)fail("invalid_elo_round_sequence");
  prevMap=round.mapIndex;prevRound=round.roundIndex;
  const result=calculateEloRound(policy,current,round.finishOrder);
  history.push({mapIndex:round.mapIndex,roundIndex:round.roundIndex,updates:result.updates,totalRatingDelta:result.totalRatingDelta});
  current=result.updates.map(p=>({tmidNumber:p.tmidNumber,rating:p.newRating,roundsPlayed:p.newRoundsPlayed}));
 }
 return {schema:"zenith.elo-simulation.v1",policy,initial,history,final:current.map(p=>({...p,provisional:isProvisional(p.roundsPlayed,policy)})),competitiveCreditAllowed:false};
}
