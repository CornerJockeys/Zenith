import {FFA_SCORING_METHOD} from "./scrim-format.js";
const finite=(x,min,max)=>typeof x==="number"&&Number.isFinite(x)&&x>=min&&x<=max;
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
// Proposal only: one equal-weight pairwise comparison per opponent per scrim,
// all expectations from the same pre-scrim ratings. No ledger or authority.
export function normalizeFfaEloPolicy(policy){
 const keys=["method","kBase","kBonus","kDecay","denominator"];
 if(!policy||Object.keys(policy).length!==keys.length||Object.keys(policy).some(k=>!keys.includes(k))||
 policy.method!=="ffa_pairwise_scrim_v1"||!finite(policy.kBase,0,1000)||!finite(policy.kBonus,0,1000)||policy.kBase+policy.kBonus<=0||
 !finite(policy.kDecay,0,100)||!finite(policy.denominator,1,1000000))throw Error("invalid_ffa_elo_policy");
 return Object.fromEntries(keys.map(k=>[k,policy[k]]));
}
export function previewFfaScrimElo(policy,states,candidate){
 policy=normalizeFfaEloPolicy(policy);
 if(candidate?.schema!=="zenith.scrim-ffa-scoring-candidate.v1"||candidate.rules?.method!==FFA_SCORING_METHOD||candidate.status!=="calculated"||candidate.findings?.length!==0||candidate.scoringVerified!==false||candidate.competitiveCreditAllowed!==false||
 !Array.isArray(states)||states.length!==4||!Array.isArray(candidate.finishOrder)||candidate.finishOrder.length!==4)throw Error("ffa_elo_candidate_unconfirmed");
 const ids=new Set(states.map(p=>p.tmidNumber)),ranks=new Map(candidate.finishOrder.map(p=>[p.tmidNumber,p.position]));
 if(ids.size!==4||ranks.size!==4||new Set(ranks.values()).size!==4||[...ranks].some(([id,r])=>!ids.has(id)||!integer(r,1,4))||
 states.some(p=>!integer(p.tmidNumber,1,Number.MAX_SAFE_INTEGER)||!integer(p.rating,0,2000)||!integer(p.scrimsPlayed,0,Number.MAX_SAFE_INTEGER-1)))throw Error("invalid_ffa_elo_field");
 const updates=[...states].sort((a,b)=>a.tmidNumber-b.tmidNumber).map(p=>{
  let expected=0,actual=0;
  for(const o of states){
   if(o.tmidNumber===p.tmidNumber)continue;
   expected+=1/(1+10**((o.rating-p.rating)/policy.denominator));
   actual+=Number(ranks.get(p.tmidNumber)<ranks.get(o.tmidNumber));
  }
  expected/=3;actual/=3;
  const k=policy.kBase+policy.kBonus*Math.exp(-policy.kDecay*p.scrimsPlayed);
  const rawDelta=k*(actual-expected),newRating=Math.max(0,Math.min(2000,Math.round(p.rating+rawDelta)));
  return {tmidNumber:p.tmidNumber,position:ranks.get(p.tmidNumber),oldRating:p.rating,newRating,ratingDelta:newRating-p.rating,expectedScore:expected,actualScore:actual,kFactor:k,oldScrimsPlayed:p.scrimsPlayed,newScrimsPlayed:p.scrimsPlayed+1};
 });
 return {schema:"zenith.ffa-elo-preview.v1",policy,updates,scoringVerified:false,competitiveCreditAllowed:false};
}
