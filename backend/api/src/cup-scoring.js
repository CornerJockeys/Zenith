// Side-effect-free Cup scoring audit. Unknown evidence triggers review, not invented points.
const finding=(code,severity,details={})=>({code,severity,...details});
const key=p=>String(p.login||p.name||"").trim().toLowerCase();
export function verifyCupScoring(parsed,cup={}) {
  const findings=[];
  const add=(code,severity,details)=>findings.push(finding(code,severity,details));
  const distribution=String(cup.pointsDistribution??"").split(",").map(Number);
  const threshold=Number(cup.finalistThreshold);
  const winnersRequired=Number(cup.winnersRequired);
  if(!distribution.length||distribution.some(x=>!Number.isSafeInteger(x)||x<0)||!Number.isSafeInteger(threshold)||threshold<1||!Number.isSafeInteger(winnersRequired)||winnersRequired<1){
    add("cup_rules_invalid","block");return {findings,maps:[]};
  }
  const reports=[];
  for(const [mapIndex,map] of (parsed.maps??[]).entries()){
    const totals=new Map(),winners=new Set();
    let checkableRounds=0;
    const scoring=(map.rounds??[]).filter(r=>r.kind==="scoring");
    for(const round of scoring){
      const racers=(round.players??[]).filter(p=>key(p));
      const roundIndex=round.roundIndex;
      if(!racers.length){add("cup_round_missing_players","review",{mapIndex,roundIndex});continue;}
      const entries=racers.map(p=>({id:key(p),points:Number(p.roundPoints),total:Number(p.cumulativePoints),finished:p.finished===true,position:p.finishPosition,tied:p.finishPositionTied===true}));
      if(entries.some(p=>!Number.isFinite(p.points)||p.points<0||!Number.isFinite(p.total)||p.total<0)){
        add("cup_round_invalid_points","block",{mapIndex,roundIndex});continue;
      }
      const positive=entries.filter(p=>p.points>0).map(p=>p.points).sort((a,b)=>b-a);
      const allowed=[...distribution].sort((a,b)=>b-a);
      if(positive.length>allowed.length||positive.some((p,i)=>p!==allowed[i])){
        // Fewer finishers can leave gaps in the advertised awards; do not assert
        // a strict ranking when the export lacks finish positions or time.
        const remaining=[...distribution];
        const valid=positive.every(p=>{const i=remaining.indexOf(p);if(i<0)return false;remaining.splice(i,1);return true;});
        if(!valid)add("cup_points_distribution_mismatch","block",{mapIndex,roundIndex,awarded:positive,expected:distribution});
      }
      for(const entry of entries){
        const before=totals.get(entry.id);
        if(before!=null&&entry.total!==before+entry.points)
          add("cup_cumulative_points_mismatch","block",{mapIndex,roundIndex,player:entry.id,previous:before,awarded:entry.points,observed:entry.total});
        if(before==null&&entry.total<entry.points)
          add("cup_first_round_points_invalid","block",{mapIndex,roundIndex,player:entry.id});
        totals.set(entry.id,entry.total);
      }
      checkableRounds++;
      // Cup finalist must have qualified BEFORE the winning round.
      // A points award cannot establish first place. Use the parsed race placement.
      const firstPlace=entries.filter(e=>e.finished&&e.position===1&&!e.tied);
      if(entries.some(e=>e.finished&&e.position==null)||entries.some(e=>e.position===1&&e.tied))
        add("cup_finishing_order_unverified","review",{mapIndex,roundIndex});
      for(const racer of firstPlace){
        const before=racer.total-racer.points;
        if(before>=threshold)winners.add(racer.id);
      }
      if(firstPlace.length!==1)add("cup_round_winner_ambiguous","review",{mapIndex,roundIndex});
      if(winners.size>=winnersRequired&&round!==scoring.at(-1))
        add("cup_rounds_after_winner","review",{mapIndex,roundIndex});
    }
    if(!checkableRounds)add("cup_no_scoring_evidence","review",{mapIndex});
    if(winners.size<winnersRequired)add("cup_winner_not_confirmed","review",{mapIndex,confirmed:winners.size,required:winnersRequired});
    reports.push({mapIndex,roundsChecked:checkableRounds,winners:[...winners],finalTotals:Object.fromEntries(totals)});
  }
  return {findings,maps:reports};
}
