import {buildParticipantResolver} from "./match-evidence-identity.js";
import {substituteTermAllowsMatch} from "./substitute-transactions.js";
const fail=code=>{throw Error(code)};
const pos=n=>Number.isSafeInteger(n)&&n>0;
const key=x=>typeof x==="string"&&x.length>0;
const sorted=a=>[...a].sort((x,y)=>x.franchiseKey.localeCompare(y.franchiseKey)||x.slotKey.localeCompare(y.slotKey));
const pair=x=>JSON.stringify([x.franchiseKey,x.slotKey]);
export function managedRoster(policy,roster){return !!policy?.policy?.rosterManagement||!!roster?.roster?.groups?.some(g=>Array.isArray(g.substituteSlots));}
function context(event,p,r){
 const s=event.scope,teams=[s?.homeTeamKey,s?.awayTeamKey];
 if(s?.origin!=="at_source"||event.issues?.length||!pos(s.scheduledStartAt)||!p?.policy?.divisions?.includes(s.fixtureDivision)||r?.policyRevision!==p.revision||!teams.every(key)||teams[0]===teams[1])fail("covered_usage_scope_unconfirmed");
 const groups=teams.map(t=>r.roster.groups.find(g=>g.division===s.fixtureDivision&&g.franchiseKey===t));
 if(groups.some(g=>!g||!Array.isArray(g.slots)||g.slots.length!==3||new Set(g.slots.map(x=>x.slotKey)).size!==3))fail("covered_usage_roster_unconfirmed");
 return {s,teams,groups};
}
export function validateHistoricalLineup(event,p,r,review){
 const {s,teams,groups}=context(event,p,r),l=review?.lineup,rule=p.policy.rosterManagement?.matchCoverage;
 if(!pos(review?.revision)||!l||l.schema!=="zenith.match-lineup.v1"||!rule||l.matchId!==event.matchId||l.seasonId!==s.seasonId||l.division!==s.fixtureDivision||l.roundKey!==s.roundKey||l.scheduleVersion!==s.scheduleVersion||l.scheduledStartAt!==s.scheduledStartAt||l.policyRevision!==p.revision||l.rosterRevision!==r.revision||l.granularity!==rule.granularity||!pos(review.recordedAt)||review.recordedAt>=s.scheduledStartAt||!Array.isArray(l.maps)||l.maps.length!==p.policy.scoring?.mapCount||!l.maps.length)fail("covered_usage_lineup_unconfirmed");
 const personSlots=new Map(),subIds=new Set();
 for(const [i,m] of l.maps.entries()){
  if(m.mapIndex!==i||!Array.isArray(m.players)||m.players.length!==4||new Set(m.players.map(x=>x.tmidNumber)).size!==4||new Set(m.players.map(x=>x.accountId)).size!==4||new Set(m.players.map(x=>JSON.stringify([x.franchiseKey,x.activeSlotKey]))).size!==4||teams.some(t=>m.players.filter(x=>x.franchiseKey===t).length!==2))fail("covered_usage_lineup_invalid");
  if(rule.granularity==="match"&&i&&JSON.stringify(m.players)!==JSON.stringify(l.maps[0].players))fail("covered_usage_lineup_invalid");
  for(const x of m.players){
   const g=groups[teams.indexOf(x.franchiseKey)],slot=g?.slots.find(y=>y.slotKey===x.activeSlotKey),sub=x.designation==="substitute";
   const member=(sub?g?.substitutePlayers:g?.players)?.find(y=>y.tmidNumber===x.tmidNumber&&y.membershipId===x.membershipId&&y.accountId===x.accountId&&y.slotKey===x.rosterSlotKey);
   if(!slot||!member||!pos(x.tmidNumber)||!key(x.accountId)||!key(x.membershipId))fail("covered_usage_identity_mismatch");
   if(sub){
    if(!g.substituteSlots?.some(y=>y.slotKey===member.slotKey&&y.membershipId===member.membershipId)||!key(x.signingTransactionId)||x.signingTransactionId!==member.signing?.transactionId||!substituteTermAllowsMatch(member.signing,l))fail("covered_usage_substitute_term_mismatch");
    subIds.add(x.tmidNumber);
   }else if(x.designation!=="active"||slot.membershipId!==member.membershipId||slot.slotKey!==member.slotKey||x.signingTransactionId!==null)fail("covered_usage_active_slot_mismatch");
   const k=JSON.stringify([x.franchiseKey,x.activeSlotKey]);
   if(personSlots.has(x.tmidNumber)&&personSlots.get(x.tmidNumber)!==k)fail("covered_usage_player_slot_changed");
   personSlots.set(x.tmidNumber,k);
  }
 }
 if(JSON.stringify([...subIds].sort((a,b)=>a-b))!==JSON.stringify(l.reviewedSubstitutes))fail("covered_usage_substitute_review_mismatch");
 return l;
}
export function normalizeCoveredNcp(event,p,r,charges){
 const {teams,groups}=context(event,p,r),mode=p.policy.usage?.ncpUsage;
 if(event.sourceKind!=="ncp"||!Array.isArray(charges)||charges.length>6||!(mode==="none"&&charges.length===0||mode==="reviewed_slots"&&charges.length>0))fail("covered_ncp_usage_unconfigured");
 const rows=charges.map(x=>{
  if(!x||!teams.includes(x.franchiseKey)||!groups[teams.indexOf(x.franchiseKey)].slots.some(y=>y.slotKey===x.slotKey))fail("covered_ncp_slot_invalid");
  return {franchiseKey:x.franchiseKey,slotKey:x.slotKey};
 });
 if(new Set(rows.map(pair)).size!==rows.length)fail("covered_ncp_duplicate_slot");
 return {schema:"zenith.covered-slot-allocation.v1",kind:"ncp_charge",lineupRevision:null,mapCount:0,players:[],charges:sorted(rows)};
}
export function normalizeCoveredPlayed(event,p,r,review,actualMaps){
 if(event.sourceKind!=="publication")fail("covered_usage_source_invalid");
 const l=validateHistoricalLineup(event,p,r,review);
 return {...deriveCoveredSlotCharges(l,actualMaps),lineupRevision:review.revision,mapCount:l.maps.length};
}
// Stable published scoring identities must independently agree with the reviewed
// actual field on every map. This is not a new validated telemetry adapter.
export function publishedLineupFields(event,review){
 const l=review.lineup,snap=event.snapshot;
 if(JSON.stringify(snap?.resolution?.matchLineup)!==JSON.stringify({revision:review.revision,lineup:l})||event.result?.parserVersion!=="zenith.match-export.v2"||!Array.isArray(event.result.maps)||event.result.maps.length!==l.maps.length)fail("covered_usage_snapshot_lineup_mismatch");
 const roster=snap.players??[],resolve=buildParticipantResolver(roster,{strict:true});
 return event.result.maps.map((map,i)=>{
  const plan=l.maps[i],expected=plan.players.map(x=>x.tmidNumber).sort((a,b)=>a-b);
  if(map.mapIndex!==i||!Array.isArray(map.rounds)||!map.rounds.length)fail("covered_usage_published_field_mismatch");
  const seen=new Set();
  for(const round of map.rounds){
   if(round.kind!=="scoring"||!Number.isSafeInteger(round.roundIndex)||round.roundIndex<0||seen.has(round.roundIndex)||!Array.isArray(round.players)||round.players.length!==4)fail("covered_usage_published_field_mismatch");
   seen.add(round.roundIndex);
   const ids=round.players.map(x=>{
    const {entry}=resolve(x,map.finalPodium??[]);
    const p=plan.players.find(y=>y.tmidNumber===entry?.tmidNumber);
    if(!p||p.franchiseKey!==entry.franchiseKey||(entry.login??entry.accountId)!==p.accountId)fail("covered_usage_published_field_mismatch");
    return p.tmidNumber;
   }).sort((a,b)=>a-b);
   if(JSON.stringify(ids)!==JSON.stringify(expected))fail("covered_usage_published_field_mismatch");
  }
  return {mapIndex:i,tmidNumbers:expected};
 });
}
export function deriveCoveredSlotCharges(lineup,actualMaps){
 if(lineup?.schema!=="zenith.match-lineup.v1"||!Array.isArray(lineup.maps)||!Array.isArray(actualMaps)||actualMaps.length!==lineup.maps.length)fail("lineup_actual_maps_unconfirmed");
 const charges=new Map(),people=new Map();
 for(let i=0;i<lineup.maps.length;i++){
  const planned=lineup.maps[i],actual=actualMaps[i];
  if(actual?.mapIndex!==planned.mapIndex||!Array.isArray(actual.tmidNumbers)||actual.tmidNumbers.length!==4||new Set(actual.tmidNumbers).size!==4||planned.players.some(p=>!actual.tmidNumbers.includes(p.tmidNumber)))fail("lineup_actual_participation_mismatch");
  for(const p of planned.players){
   const k=JSON.stringify([p.franchiseKey,p.activeSlotKey]),slot=charges.get(k)??{franchiseKey:p.franchiseKey,slotKey:p.activeSlotKey};
   charges.set(k,slot);
   const person=people.get(p.tmidNumber)??{tmidNumber:p.tmidNumber,franchiseKey:p.franchiseKey,slotKey:p.activeSlotKey,mapIndices:[]};
   if(person.franchiseKey!==p.franchiseKey||person.slotKey!==p.activeSlotKey)fail("lineup_player_slot_changed");
   person.mapIndices.push(planned.mapIndex);people.set(p.tmidNumber,person);
  }
 }
 return {schema:"zenith.covered-slot-allocation.v1",kind:"played",players:[...people.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber),charges:[...charges.values()].sort((a,b)=>a.franchiseKey.localeCompare(b.franchiseKey)||a.slotKey.localeCompare(b.slotKey))};
}
