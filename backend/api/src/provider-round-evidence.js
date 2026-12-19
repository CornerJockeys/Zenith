// Provider-neutral normalized observation contract. This is not an API
// response schema and never treats a caller-supplied "native" label as trust.
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const str=(x,n=120)=>typeof x==="string"&&x.length>0&&x.length<=n&&x===x.trim()&&!/[\u0000-\u001f\u007f]/.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&Object.keys(x).every(k=>keys.includes(k));
const fail=x=>{throw Error(x)};
const nullable=(x,fn)=>x===null||fn(x);
export function normalizeProviderRoundEvidence(value){
 if(!exact(value,["schema","leagueId","sessionKind","sessionId","scopeToken","planId","provider","clubId","activityId","internalRoomId","providerSessionId","retrievedAt","rawSha256","maps"])||value.schema!=="zenith.provider-round-observation.v1"||
 !["scrim","match"].includes(value.sessionKind)||!["nadeo-club","nadeo-competition"].includes(value.provider)||
 ![value.leagueId,value.sessionId,value.planId,value.activityId,value.internalRoomId,value.providerSessionId].every(x=>str(x))||
 !(value.sessionKind==="scrim"?sha(value.scopeToken):typeof value.scopeToken==="string"&&/^[1-9]\d*$/.test(value.scopeToken))||
 !int(value.clubId,1)||!int(value.retrievedAt,1)||!sha(value.rawSha256)||!Array.isArray(value.maps)||!int(value.maps.length,1,32))fail("invalid_provider_round_observation");
 let rounds=0,rows=0;const mapIds=new Set(),roundIds=new Set();
 const maps=value.maps.map((m,mapIndex)=>{
  if(!exact(m,["mapIndex","uid","providerMapId","rounds"])||m.mapIndex!==mapIndex||!str(m.uid)||!str(m.providerMapId)||mapIds.has(m.providerMapId)||!Array.isArray(m.rounds)||!m.rounds.length)fail("invalid_provider_map_observation");
  mapIds.add(m.providerMapId);rounds+=m.rounds.length;if(rounds>512)fail("provider_round_observation_limit");
  return {mapIndex,uid:m.uid,providerMapId:m.providerMapId,rounds:m.rounds.map((r,roundIndex)=>{
   if(!exact(r,["roundIndex","providerRoundId","classification","players"])||r.roundIndex!==roundIndex||!str(r.providerRoundId)||roundIds.has(r.providerRoundId)||!["scoring","non_scoring","unknown"].includes(r.classification)||!Array.isArray(r.players)||r.players.length>64)fail("invalid_provider_round_observation");
   roundIds.add(r.providerRoundId);rows+=r.players.length;if(rows>8192)fail("provider_round_observation_limit");
   const seen=new Set(),players=r.players.map(p=>{
    if(!exact(p,["accountId","side","finishState","roundPoints","placement","finishTimeMs"])||!str(p.accountId)||seen.has(p.accountId)||!["A","B",null].includes(p.side)||!["finished","dnf","unknown"].includes(p.finishState)||!nullable(p.roundPoints,x=>int(x,0,1000000))||!nullable(p.placement,x=>int(x,1,64))||!nullable(p.finishTimeMs,x=>int(x,1))||p.finishState!=="finished"&&p.finishTimeMs!==null)fail("invalid_provider_participant_observation");
    seen.add(p.accountId);return {accountId:p.accountId,side:p.side,finishState:p.finishState,roundPoints:p.roundPoints,placement:p.placement,finishTimeMs:p.finishTimeMs};
   }).sort((a,b)=>a.accountId.localeCompare(b.accountId));
   return {roundIndex,providerRoundId:r.providerRoundId,classification:r.classification,players};
  })};
 });
 return {...value,maps};
}
// Compare only independently retrievable facts to the reviewed recorder
// candidate. A matching synthetic payload is not proof of independence,
// provider authority, round classification, finish placement or entitlement.
export function compareProviderScrimRounds({observation,expectedRoom,plan,candidate}){
 const o=normalizeProviderRoundEvidence(observation),findings=[];
 const add=(code,severity,details={})=>findings.push({code,severity,...details});
 if(o.sessionKind!=="scrim"||!plan?.plan||!sha(plan.sha256)||!Array.isArray(plan.plan.maps)||!Array.isArray(plan.plan.participants)||candidate?.schema!=="zenith.scrim-scoring-candidate.v1"||!Array.isArray(candidate.maps))fail("invalid_provider_scrim_comparison");
 const p=plan.plan;
 if(o.leagueId!==p.leagueId||o.sessionId!==p.scrimId||o.scopeToken!==plan.sha256||!expectedRoom||expectedRoom.stale||expectedRoom.scopeToken!==plan.sha256||o.planId!==expectedRoom.planId||o.provider!==expectedRoom.provider||o.clubId!==expectedRoom.clubId||o.activityId!==expectedRoom.activityId||o.internalRoomId!==expectedRoom.internalRoomId)add("provider_room_identity_mismatch","block");
 if(candidate.status!=="calculated"||candidate.findings?.length!==0)add("recorder_scoring_candidate_unconfirmed","review");
 if(o.maps.length!==p.maps.length||candidate.maps.length!==p.maps.length)add("provider_map_count_mismatch","block");
 const byAccount=new Map(p.participants.map(x=>[x.accountId,x]));
 if(byAccount.size!==p.participants.length||p.participants.some(x=>!str(x.accountId)||!int(x.tmidNumber,1)||!["A","B"].includes(x.side)))fail("invalid_provider_scrim_comparison");
 const expectedIds=p.participants.map(x=>x.tmidNumber).sort((a,b)=>a-b);
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 for(const m of o.maps){
  const i=m.mapIndex,rec=candidate.maps[i];
  if(m.uid!==p.maps[i]?.uid||m.uid!==rec?.uid||rec?.mapIndex!==i){add("provider_map_order_mismatch","block",{mapIndex:i});continue;}
  if(m.rounds.some(r=>r.classification==="unknown"))add("provider_round_classification_unknown","review",{mapIndex:i});
  const scoring=m.rounds.filter(r=>r.classification==="scoring");
  if(!Array.isArray(rec.rounds)||rec.rounds.length!==scoring.length){add("provider_scoring_round_count_mismatch","block",{mapIndex:i});continue;}
  for(const [ordinal,r] of scoring.entries()){
   const loc={mapIndex:i,scoringRoundOrdinal:ordinal,providerRoundId:r.providerRoundId};
   const facts=[],ids=new Set(),reported=rec.rounds[ordinal]?.players;
   const byTmid=new Map(Array.isArray(reported)?reported.map(x=>[x.tmidNumber,x]):[]);
   for(const x of r.players){
    const member=byAccount.get(x.accountId);
    if(!member||ids.has(member.tmidNumber)){add("provider_participant_identity_mismatch","block",loc);continue;}
    ids.add(member.tmidNumber);
    if(x.side!==member.side)add("provider_participant_side_mismatch",x.side===null?"review":"block",{...loc,tmidNumber:member.tmidNumber});
    if(x.finishState==="unknown"||x.roundPoints===null||x.finishState==="finished"&&(x.placement===null||x.finishTimeMs===null))add("provider_participant_fact_unknown","review",{...loc,tmidNumber:member.tmidNumber});
    const local=byTmid.get(member.tmidNumber),playerLoc={...loc,tmidNumber:member.tmidNumber};
    if(local){
     for(const [field,max] of [["finishTimeMs",Number.MAX_SAFE_INTEGER],["placement",64]]){
      const a=local[field],b=x[field],validA=int(a,1,max),validB=int(b,1,max);
      // Both sources may explicitly lack DNF placement/time. Do not invent a rank.
      if(a!=null&&!validA||field==="finishTimeMs"&&a!=null&&local.finished!==true)add("recorder_timing_fact_invalid","block",{...playerLoc,field});
      else if(validA&&validB&&a!==b)add("provider_recorder_timing_disagreement","block",{...playerLoc,field});
      else if(x.finishState==="finished"&&(!validA||!validB)||validA!==validB)add("provider_recorder_timing_unconfirmed","review",{...playerLoc,field});
     }
    }
    facts.push({tmidNumber:member.tmidNumber,side:x.side,points:x.roundPoints,finished:x.finishState==="unknown"?null:x.finishState==="finished",dnf:x.finishState==="unknown"?null:x.finishState==="dnf"});
   }
   if(!same([...ids].sort((a,b)=>a-b),expectedIds))add("provider_participation_incomplete","block",loc);
   const actual=facts.sort((a,b)=>a.tmidNumber-b.tmidNumber);
   const core=Array.isArray(reported)?reported.map(({tmidNumber,side,points,finished,dnf})=>({tmidNumber,side,points,finished,dnf})).sort((a,b)=>a.tmidNumber-b.tmidNumber):null;
   if(!core||!same(actual,core))add("provider_recorder_round_disagreement","block",loc);
  }
 }
 const comparisonFindings=[...findings];
 add("provider_source_uncommissioned","review");
 return {schema:"zenith.provider-scrim-comparison.v1",status:comparisonFindings.some(x=>x.severity==="block")?"blocked":comparisonFindings.length?"review":"facts_agree",findings,providerSessionId:o.providerSessionId,rawSha256:o.rawSha256,sourceAuthenticated:false,independentSourceVerified:false,competitiveCreditAllowed:false};
}
