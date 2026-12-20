import {FFA_SCORING_METHOD,isFfaPlan,validFfaField} from "./scrim-format.js";
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=code=>{throw Error(code)};
const reported=f=>f?.state==="reported"?f.value:null;
export function normalizeFfaScoringPolicy(value){
 const keys=["method","dnfTreatment","dnfPenaltyMs","tieTreatment","minimumFinishesPerMap"];
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(k=>!keys.includes(k))||
 value.method!==FFA_SCORING_METHOD||!["reported_points","zero_only","reject"].includes(value.dnfTreatment)||
 !int(value.dnfPenaltyMs,0,120000)||value.dnfTreatment==="reject"&&value.dnfPenaltyMs!==0||
 value.tieTreatment!=="average_time_then_review"||!int(value.minimumFinishesPerMap,0,512))fail("invalid_scrim_scoring_policy");
 return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
// Rank map by aggregate reported round points, then mean actual run time.
// Rank scrim by sum of map placements, then mean actual run time across
// selected rounds. Equal or missing tie-break facts require review, never
// pick a winner by TMID/slot or treat bestTime as a current finish.
function rank(rows,metric,direction,add,loc){
 const groups=new Map();
 for(const p of rows){const k=p[metric],g=groups.get(k)??[];g.push(p);groups.set(k,g);}
 const ranks=new Map();
 let position=1;
 for(const key of [...groups.keys()].sort((a,b)=>direction*(a-b))){
  const group=groups.get(key);
  if(group.length===1){ranks.set(group[0].tmidNumber,position++);continue;}
  if(group.some(p=>p.timingSamples!==p.roundCount||p.roundCount===0)){
   add("scrim_ffa_tiebreak_timing_unconfirmed",{...loc,tmidNumbers:group.map(p=>p.tmidNumber)});position+=group.length;continue;
  }
  // Equal number of samples in each full-field map/session: compare exact
  // integer totals rather than rounded display averages.
  group.sort((a,b)=>a.totalTimeMs-b.totalTimeMs||a.tmidNumber-b.tmidNumber);
  const tied=group.some((p,i)=>i>0&&p.totalTimeMs===group[i-1].totalTimeMs);
  if(tied){add("scrim_ffa_exact_tie_unresolved",{...loc,tmidNumbers:group.map(p=>p.tmidNumber)});position+=group.length;continue;}
  for(const p of group)ranks.set(p.tmidNumber,position++);
 }
 return ranks;
}
export function calculateFfaCandidate(chosen,validity,plan,rules){
 if(!isFfaPlan(plan)||!validFfaField(plan.participants)||validity?.rules?.teamSize!==1)fail("invalid_scrim_scoring_policy");
 const findings=[...chosen.findings],add=(code,loc={})=>findings.push({code,severity:"review",...loc});
 const ids=plan.participants.map(p=>p.tmidNumber).sort((a,b)=>a-b);
 const fresh=id=>({tmidNumber:id,points:0,finishes:0,dnfs:0,totalTimeMs:0,timingSamples:0,roundCount:0,mapPlacementSum:0});
 const totals=new Map(ids.map(id=>[id,fresh(id)]));
 const project=(p,placement)=>({...p,averageTimeMs:p.roundCount>0&&p.timingSamples===p.roundCount?p.totalTimeMs/p.roundCount:null,placement:placement??null});
 const maps=chosen.maps.map(m=>{
  const counts=new Map(ids.map(id=>[id,fresh(id)]));
  const rounds=m.rounds.map(r=>{
   const loc={mapIndex:m.mapIndex,roundIndex:r.roundIndex};
   const seen=new Set(),players=[];
   for(const p of r.players){
    const id=p.tmidNumber,c=counts.get(id);
    if(!c||seen.has(id)||p.identity&&p.identity!=="resolved"){add("scrim_ffa_field_unconfirmed",loc);continue;}
    seen.add(id);c.roundCount++;
    const finished=reported(p.finished),dnf=reported(p.dnf),points=reported(p.roundPoints);
    const finishTime=reported(p.reportedFinishTimeMs),unfinishedTime=reported(p.reportedUnfinishedTimeMs);
    if(typeof finished!=="boolean"||typeof dnf!=="boolean"||finished===dnf||!int(points,0,1000000)){
     add("scrim_ffa_player_fact_unconfirmed",{...loc,tmidNumber:id});continue;
    }
    if(dnf&&(rules.dnfTreatment==="reject"||rules.dnfTreatment==="zero_only"&&points!==0))add("scrim_ffa_dnf_policy_mismatch",{...loc,tmidNumber:id});
    if(p.reportedFinishTimeMs?.state==="invalid"||p.reportedUnfinishedTimeMs?.state==="invalid"||
      (finished&&unfinishedTime!==null)||(dnf&&finishTime!==null))add("scrim_ffa_timing_fact_invalid",{...loc,tmidNumber:id});
    const observed=finished?finishTime:unfinishedTime;
    if(observed!==null&&!int(observed,1,86400000))add("scrim_ffa_timing_fact_invalid",{...loc,tmidNumber:id});
    const time=int(observed,1,86400000)?observed+(dnf?rules.dnfPenaltyMs:0):null;
    c.points+=points;c.finishes+=Number(finished);c.dnfs+=Number(dnf);
    if(time!==null){c.timingSamples++;c.totalTimeMs+=time;}
    players.push({tmidNumber:id,points,finished,dnf,finishTimeMs:finished?finishTime:null,unfinishedTimeMs:dnf?unfinishedTime:null,adjustedTimeMs:time});
   }
   if(seen.size!==4||r.players.length!==4)add("scrim_ffa_field_unconfirmed",loc);
   return {roundIndex:r.roundIndex,players:players.sort((a,b)=>a.tmidNumber-b.tmidNumber)};
  });
  for(const p of counts.values())if(p.finishes<rules.minimumFinishesPerMap)add("scrim_ffa_minimum_finishes_unmet",{mapIndex:m.mapIndex,tmidNumber:p.tmidNumber});
  const ranks=rank([...counts.values()],"points",-1,add,{mapIndex:m.mapIndex});
  for(const p of counts.values()){
   const t=totals.get(p.tmidNumber);
   for(const k of ["points","finishes","dnfs","totalTimeMs","timingSamples","roundCount"])t[k]+=p[k];
   if(ranks.has(p.tmidNumber))t.mapPlacementSum+=ranks.get(p.tmidNumber);
  }
  return {mapIndex:m.mapIndex,uid:m.uid,rounds,players:[...counts.values()].map(p=>project(p,ranks.get(p.tmidNumber)))};
 });
 const ranks=findings.length?new Map():rank([...totals.values()],"mapPlacementSum",1,add,{scope:"scrim"});
 const calculated=findings.length===0&&ranks.size===4;
 // Partial diagnostics preserve evidence, but no provisional winner on a blocked candidate.
 return {schema:"zenith.scrim-ffa-scoring-candidate.v1",status:calculated?"calculated":"review",rules,findings,
 maps,players:[...totals.values()].map(p=>project(p,calculated?ranks.get(p.tmidNumber):null)),
 finishOrder:calculated?[...totals.keys()].map(tmidNumber=>({tmidNumber,position:ranks.get(tmidNumber)})).sort((a,b)=>a.position-b.position):null,
 scoringVerified:false,competitiveCreditAllowed:false};
}
