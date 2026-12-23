import {isFfaPlan,validFfaField,FFA_SLOTS,FFA_SCORING_METHOD} from './scrim-format.js';
// Compare complete shadow candidates, not source hashes or winners alone.
// Agreement is corroboration, not proof of independent capture or official scoring.
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export function compareRecorderScrimCandidates(receipts,plan,{coverageComplete=false,contextConfirmed=false}={}){
 const findings=[],groups=new Map(),eligible=[];
 const add=(code,details={})=>findings.push({code,...details});
 const ffa=isFfaPlan(plan),slots=ffa?FFA_SLOTS:["A","B"];
 if(ffa&&!validFfaField(plan.participants))add("recorder_comparison_field_unconfirmed");
 const side=new Map((plan?.participants??[]).map(p=>[p.tmidNumber,p.side]));
 const result=()=>({schema:"zenith.recorder-scrim-comparison.v1",
  status:findings.length?"review":"observational_agreement",findings,
  groups:[...groups.values()].map(g=>g.map(r=>r.receiptId)),
  distinctSubmitters:[...new Set(eligible.map(r=>r.tmidNumber))].sort((a,b)=>a-b),
  candidate:findings.length?null:eligible[0]?.recorderCandidate.candidate??null,
  nativePodiumObservations:findings.length?null:eligible[0]?.recorderCandidate.nativePodiumObservations??null,
  independenceVerified:false,scoringVerified:false,competitiveCreditAllowed:false});
 if(!coverageComplete)add("recorder_comparison_coverage_unconfirmed");
 if(!contextConfirmed)add("recorder_comparison_context_unconfirmed");
 if(!Array.isArray(receipts)||receipts.length>8){add("recorder_comparison_receipt_limit");return result();}
 for(const r of receipts){
  const c=r.recorderCandidate;
  if(r.integrity!=="verified"||r.comparison!=="observation_only"||!sha(r.rawSha256)||
   !slots.includes(side.get(r.tmidNumber))||c?.status!=="calculated_observation"||
   c.candidate?.status!=="calculated"||ffa&&(c.candidate.schema!=="zenith.scrim-ffa-scoring-candidate.v1"||c.candidate.rules?.method!==FFA_SCORING_METHOD)||c.scoringVerified!==false||c.competitiveCreditAllowed!==false||
   c.candidate.scoringVerified!==false||c.candidate.competitiveCreditAllowed!==false||
   !Array.isArray(c.selection)||c.findings?.length||c.candidate.findings?.length){
   add("recorder_comparison_receipt_unconfirmed",{receiptId:r.receiptId});continue;
  }
  // Canonical calculator output orders participants by TMID. Include selection
  // and every scoring fact, not just map totals. No local clock/sequence IDs.
  const signature=JSON.stringify([c.selection,c.candidate,c.nativePodiumObservations??null]);
  const group=groups.get(signature)??[];group.push(r);groups.set(signature,group);
  eligible.push(r);
 }
 if(groups.size>1)add("recorder_comparison_disagreement");
 const actors=new Set(eligible.map(r=>r.tmidNumber));
 if(actors.size<2)add("recorder_comparison_distinct_submitters_required");
 const opposing=[...groups.values()].some(g=>g.some(a=>g.some(b=>
  a.tmidNumber!==b.tmidNumber&&side.get(a.tmidNumber)!==side.get(b.tmidNumber)&&a.rawSha256!==b.rawSha256)));
 if(!opposing)add("recorder_comparison_opposing_distinct_content_required");
 return result();
}
