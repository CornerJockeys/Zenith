import {FFA_SCORING_METHOD,isFfaPlan} from "./scrim-format.js";
import {normalizeFfaScoringPolicy,calculateFfaCandidate} from "./scrim-ffa-scoring.js";
import {selectReviewedScrimRounds} from "./scrim-round-evidence.js";
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
export function normalizeScrimScoringPolicy(value){
 if(value==null)return null;
 if(value.method===FFA_SCORING_METHOD)return normalizeFfaScoringPolicy(value);
 const keys=["method","dnfTreatment","tieTreatment","minimumFinishesPerMap"];
 if(typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(k=>!keys.includes(k))||
 value.method!=="reported_round_points_sum_v1"||!["reported_points","zero_only","reject"].includes(value.dnfTreatment)||!["allow_draw","reject"].includes(value.tieTreatment)||!int(value.minimumFinishesPerMap,0,512))fail("invalid_scrim_scoring_policy");
 return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
// Opt-in calculation model; not an approved league ruleset or trusted scorer.
// Full field required. Explicit optional current-run facts are carried separately
// from scoring; never derive them from best time, podium points or native color.
export function calculateScrimScoringCandidate(evidence,validity,selection,plan){
 const rules=normalizeScrimScoringPolicy(validity?.scoring);
 if(!rules)fail("scrim_scoring_policy_required");
 const chosen=selectReviewedScrimRounds(evidence,validity,selection);
 if(rules.method===FFA_SCORING_METHOD)return calculateFfaCandidate(chosen,validity,plan,rules);
 if(isFfaPlan(plan))fail("invalid_scrim_scoring_policy");
 const findings=[...chosen.findings],sides=new Map(plan.participants.map(p=>[p.tmidNumber,p.side]));
 const add=(code,loc={})=>findings.push({code,severity:"review",...loc});
 const totals={A:0,B:0};
 const maps=chosen.maps.map(m=>{
  const mapIndex=m.mapIndex,counts=new Map([...sides.keys()].map(id=>[id,{finishes:0,dnfs:0,points:0}]));
  const score={A:0,B:0};
  const rounds=m.rounds.map(r=>{
   const loc={mapIndex,roundIndex:r.roundIndex};
   const players=r.players.map(p=>{
    const tmidNumber=p.tmidNumber,side=sides.get(tmidNumber),count=counts.get(tmidNumber);
    const points=p.roundPoints?.state==="reported"&&int(p.roundPoints.value,0,1000000)?p.roundPoints.value:null;
    const finished=p.finished?.state==="reported"?p.finished.value:null,dnf=p.dnf?.state==="reported"?p.dnf.value:null;
    // Preserve the historical candidate shape for records without explicit facts.
    const timing={};
    if(p.reportedFinishTimeMs?.state==="reported")timing.finishTimeMs=p.reportedFinishTimeMs.value;
    if(p.reportedPlacement?.state==="reported")timing.placement=p.reportedPlacement.value;
    if(p.reportedFinishTimeMs?.state==="invalid"||p.reportedPlacement?.state==="invalid"||finished!==true&&Object.hasOwn(timing,"finishTimeMs"))add("scrim_scoring_timing_fact_invalid",{...loc,tmidNumber});
    if(!count||!side||points===null||finished===null||dnf===null||finished===dnf){add("scrim_scoring_player_fact_unconfirmed",{...loc,tmidNumber});return {tmidNumber,side:side??null,points,finished,dnf,...timing};}
    if(dnf&&(rules.dnfTreatment==="reject"||rules.dnfTreatment==="zero_only"&&points!==0))add("scrim_scoring_dnf_policy_mismatch",{...loc,tmidNumber});
    count.finishes+=Number(finished);count.dnfs+=Number(dnf);count.points+=points;score[side]+=points;
    return {tmidNumber,side,points,finished,dnf,...timing};
   }).sort((a,b)=>(a.tmidNumber??0)-(b.tmidNumber??0));
   return {roundIndex:r.roundIndex,players};
  });
  for(const [tmidNumber,count] of counts)if(count.finishes<rules.minimumFinishesPerMap)add("scrim_scoring_minimum_finishes_unmet",{mapIndex,tmidNumber});
  totals.A+=score.A;totals.B+=score.B;
  return {mapIndex,uid:m.uid,rounds,sidePoints:score,players:[...counts].sort((a,b)=>a[0]-b[0]).map(([tmidNumber,count])=>({tmidNumber,...count}))};
 });
 const outcome=totals.A===totals.B?"draw":totals.A>totals.B?"A":"B";
 if(outcome==="draw"&&rules.tieTreatment==="reject")add("scrim_scoring_draw_unresolved");
 return {schema:"zenith.scrim-scoring-candidate.v1",status:findings.length?"review":"calculated",rules,findings,maps,sidePoints:findings.length?null:totals,outcome:findings.length?null:outcome,scoringVerified:false,competitiveCreditAllowed:false};
}
