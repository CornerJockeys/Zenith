import {managedRoster,normalizeCoveredNcp,normalizeCoveredPlayed,publishedLineupFields} from "./covered-slot-accounting.js";
import {readCompetitionEvent} from "./league-competition-events.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
const fail=code=>{throw Error(code)};
const pos=v=>Number.isSafeInteger(v)&&v>0;
const text=v=>typeof v==="string"&&v.trim().length>0;
const scopeKey=(team,slot)=>JSON.stringify([team,slot]);
const activeAt=(rows,time)=>rows.filter(r=>r.effectiveAt<=time).at(-1)??null;
const groupOf=(r,division,team)=>r?.roster?.groups?.find(g=>g.division===division&&g.franchiseKey===team);
const capAt=(p,division,stage)=>p?.policy?.usage?.limits?.[division]?.[stage]??null;
const scope=e=>e.scope??{};
function rosterPlayers(roster,division,teams){
 const rows=teams.flatMap(t=>(groupOf(roster,division,t)?.players??[]).map(p=>({...p,franchiseKey:t})));
 if(teams.length!==2||teams[0]===teams[1]||teams.some(t=>!text(t)||rows.filter(p=>p.franchiseKey===t).length!==3)||
 rows.some(p=>!pos(p.tmidNumber)||!text(p.slotKey))||new Set(rows.map(p=>p.tmidNumber)).size!==6||new Set(rows.map(p=>scopeKey(p.franchiseKey,p.slotKey))).size!==6)fail("usage_roster_slots_unconfirmed");
 return rows;
}
// Record reviewed participation for a match; or explicit charge-only slot allocation
// for an NCP. A slot charge is never a claim of racing or playoff eligibility.
export function normalizeUsageAllocation(event,policy,roster,selected){
 const s=scope(event),teams=[s.homeTeamKey,s.awayTeamKey],kind=event.sourceKind;
 if(s.origin!=="at_source"||!text(s.fixtureDivision)||!text(s.stage)||!pos(s.scheduledStartAt)||event.issues?.length||
 !policy||!roster||roster.policyRevision!==policy.revision||!Array.isArray(selected)||selected.length>6||selected.some(n=>!pos(n))||new Set(selected).size!==selected.length)fail("usage_allocation_unconfirmed");
 if(!policy.policy?.divisions?.includes(s.fixtureDivision))fail("usage_division_unconfigured");
 if(managedRoster(policy,roster))fail("managed_usage_allocation_required");
 const rows=rosterPlayers(roster,s.fixtureDivision,teams);
 const chosen=selected.map(n=>{const p=rows.find(x=>x.tmidNumber===n);if(!p)fail("usage_participant_not_rostered");return {tmidNumber:n,franchiseKey:p.franchiseKey,slotKey:p.slotKey};});
 if(kind==="publication"){
  if(teams.some(t=>chosen.filter(p=>p.franchiseKey===t).length<2))fail("usage_played_field_unconfirmed");
 }else if(kind==="ncp"){
  const mode=policy.policy.usage?.ncpUsage;
  if(mode==="none"&&chosen.length!==0||mode==="reviewed_slots"&&chosen.length===0||!["none","reviewed_slots"].includes(mode))fail("ncp_usage_unconfigured");
 }else fail("usage_source_unsupported");
 return {schema:"zenith.usage-allocation.v1",kind:kind==="publication"?"played":"ncp_charge",players:chosen.sort((a,b)=>a.tmidNumber-b.tmidNumber)};
}
export async function recordReviewedUsageAllocation(db,bucket,{leagueId,eventId,actorTmidNumber,input},{now=Math.floor(Date.now()/1000)}={}){
 if(!text(leagueId)||!pos(eventId)||!pos(actorTmidNumber)||input?.confirm!==true||input.attestParticipation!==true||
 !text(input.reason)||input.reason.trim().length>500||!text(input.sourceReference)||input.sourceReference.trim().length>500||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!text(input.expectedSourceId))fail("invalid_usage_review");
 if(!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const generation=Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(leagueId).first())?.n??0);
 const event=await readCompetitionEvent(db,bucket,{leagueId,eventId}),s=scope(event);
 if(event.sourceId!==input.expectedSourceId||s.origin!=="at_source"||event.issues.length||!pos(s.scheduledStartAt))fail("usage_event_scope_changed");
 const p=await getSeasonCompetitionPolicy(db,leagueId,s.seasonId,s.scheduledStartAt),r=await getSeasonDivisionRoster(db,leagueId,s.seasonId,s.scheduledStartAt);
 if(p?.revision!==input.expectedPolicyRevision||r?.revision!==input.expectedRosterRevision)fail("usage_context_changed");
 let allocation,lineupRevision=null;
 if(managedRoster(p,r)){
  if(event.sourceKind==="publication"){
   if(!pos(input.expectedLineupRevision))fail("covered_usage_lineup_unconfirmed");
   const row=await db.prepare("SELECT revision,lineup_json,recorded_at FROM competition_match_lineups WHERE league_id=? AND match_id=? AND revision=?").bind(leagueId,event.matchId,input.expectedLineupRevision).first();
   if(!row)fail("covered_usage_lineup_unconfirmed");
   const review={revision:row.revision,lineup:JSON.parse(row.lineup_json),recordedAt:row.recorded_at};
   const actual=publishedLineupFields(event,review);
   allocation=normalizeCoveredPlayed(event,p,r,review,input.actualMaps);
   if(JSON.stringify(allocation)!==JSON.stringify(normalizeCoveredPlayed(event,p,r,review,actual)))fail("covered_usage_published_field_mismatch");
   const ref=event.snapshot?.resolution?.competitionContext;
   if(ref?.policyRevision!==p.revision||ref?.rosterRevision!==r.revision||JSON.stringify(p.policy)!==JSON.stringify(event.snapshot.competitionPolicy))fail("usage_snapshot_context_mismatch");
   lineupRevision=review.revision;
  }else allocation=normalizeCoveredNcp(event,p,r,input.charges);
 }else if(event.sourceKind==="publication"){
  const ref=event.snapshot?.resolution?.competitionContext;
  if(ref?.policyRevision!==p.revision||ref?.rosterRevision!==r.revision||JSON.stringify(p.policy)!==JSON.stringify(event.snapshot.competitionPolicy))fail("usage_snapshot_context_mismatch");
  const historical=rosterPlayers(r,s.fixtureDivision,[s.homeTeamKey,s.awayTeamKey]).map(x=>JSON.stringify([x.tmidNumber,x.franchiseKey,x.slotKey,x.accountId])).sort();
  const frozen=(event.snapshot.players??[]).map(x=>JSON.stringify([x.tmidNumber,x.franchiseKey,x.slotKey,x.login??x.accountId])).sort();
  if(JSON.stringify(historical)!==JSON.stringify(frozen))fail("usage_snapshot_roster_mismatch");
 }
 if(!allocation)allocation=normalizeUsageAllocation(event,p,r,input.tmidNumbers);
 const write=event.resultRevision?await db.prepare("INSERT INTO replacement_usage_reviews(event_id,replacement_id,league_id,season_id,policy_revision,roster_revision,allocation_json,actor_tmid_number,reason,source_reference,recorded_at,lineup_revision,expected_generation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id,replacement_id) DO NOTHING").bind(eventId,event.sourceId,leagueId,s.seasonId,p.revision,r.revision,JSON.stringify(allocation),actorTmidNumber,input.reason.trim(),input.sourceReference.trim(),now,lineupRevision,generation).run():await db.prepare("INSERT INTO competition_usage_reviews(event_id,league_id,season_id,policy_revision,roster_revision,allocation_json,actor_tmid_number,reason,source_reference,recorded_at,lineup_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING").bind(eventId,leagueId,s.seasonId,p.revision,r.revision,JSON.stringify(allocation),actorTmidNumber,input.reason.trim(),input.sourceReference.trim(),now,lineupRevision).run();
 if(Number(write.meta?.changes??0)!==1)fail("usage_review_already_recorded");
 return {eventId,policyRevision:p.revision,rosterRevision:r.revision,allocation};
}
// Derive stable slot epochs from complete roster history. A vacancy preserves
// the last occupant. A new key introduced later or missing historical group/key
// is deliberately unresolved until a reviewed baseline/correction is supported.
export function buildSlotUsageLineage(args){return buildSlotLineage({...args,axis:"usage"});}
export function buildSlotLineage({division,franchiseKey,rosters,policies,asOf,axis}){
 if(!["usage","eligibility"].includes(axis))fail("invalid_slot_lineage_axis");
 rosters=[...rosters].sort((a,b)=>a.effectiveAt-b.effectiveAt);policies=[...policies].sort((a,b)=>a.effectiveAt-b.effectiveAt);
 const history=rosters.filter(r=>r.effectiveAt<=asOf),states=new Map(),issues=[];
 let first=true;
 for(const r of history){
  const g=groupOf(r,division,franchiseKey),p=activeAt(policies,r.effectiveAt);
  if(!g||!Array.isArray(g.slots)||!p||r.policyRevision!==p.revision){
   issues.push("slot_history_unconfirmed");for(const s of states.values())s.known=false;first=false;continue;
  }
  const keys=new Set(g.slots.map(x=>x.slotKey));
  for(const [k,s] of states)if(!keys.has(k)){s.known=false;s.present=false;issues.push("slot_history_gap");}
  for(const slot of g.slots){
   const occupant=slot.membershipId===null?null:g.players.find(x=>x.membershipId===slot.membershipId&&x.slotKey===slot.slotKey)?.tmidNumber;
   let state=states.get(slot.slotKey);
   if(!state){state={slotKey:slot.slotKey,epoch:r.revision,lastOccupant:null,occupant:null,known:first,present:true,history:[]};states.set(slot.slotKey,state);if(!first)issues.push("slot_new_key_baseline_unknown");}
   if(occupant===undefined){state.known=false;issues.push("slot_occupant_unknown");}
   else if(occupant!==null&&state.lastOccupant!==null&&occupant!==state.lastOccupant){
    const mode=p.policy.slotInheritance?.[axis];
    if(mode===(axis==="usage"?"fresh":"recalculate"))state.epoch=r.revision;
    else if(mode!=="inherit_slot"){state.known=false;issues.push("slot_"+axis+"_inheritance_unconfigured");}
   }
   if(pos(occupant))state.lastOccupant=occupant;
   state.occupant=occupant??null;state.present=true;
   state.history.push({rosterRevision:r.revision,epoch:state.epoch,occupant:state.occupant,known:state.known});
  }
  first=false;
 }
 return {slots:[...states.values()],issues:[...new Set(issues)]};
}
export function calculateUsageLedger({leagueId,seasonId,division,stage,asOf,rosters,policies,events,reviews,coverageComplete=false}){
 if(![leagueId,seasonId,division,stage].every(text)||!pos(asOf)||![rosters,policies,events,reviews].every(Array.isArray))fail("invalid_usage_scope");
 // History is supplied in chronological order by the adapter; sort copies for
 // deterministic pure calculations. Do not use receipt/publication order.
 const ordered=x=>[...x].sort((a,b)=>a.effectiveAt-b.effectiveAt);
 rosters=ordered(rosters);policies=ordered(policies);
 const p=activeAt(policies,asOf),r=activeAt(rosters,asOf),limit=capAt(p,division,stage);
 const issues=[],add=(code,eventId=null)=>issues.push({code,eventId}),teams=(r?.roster?.groups??[]).filter(g=>g.division===division).map(g=>g.franchiseKey);
 if(!p||!r||r.policyRevision!==p.revision||!teams.length)add("usage_current_context_unconfirmed");
 if(!Number.isSafeInteger(limit)||limit<0)add("usage_limit_unconfigured");
 if(!coverageComplete)add("usage_coverage_incomplete");
 const histories=new Map(teams.map(t=>[t,buildSlotUsageLineage({division,franchiseKey:t,rosters,policies,asOf})]));
 for(const h of histories.values())for(const code of h.issues)add(code);
 const slots=new Map(),personal=new Map();
 for(const [t,h] of histories)for(const s of h.slots)slots.set(scopeKey(t,s.slotKey),{teamKey:t,...s,lifetimeCharges:0,currentEpochCharges:0});
 const byEvent=new Map(),duplicateReviews=new Set();
 for(const v of reviews){if(byEvent.has(v.eventId))duplicateReviews.add(v.eventId);byEvent.set(v.eventId,v);}
 const selected=events.filter(e=>e.leagueId===leagueId&&(scope(e).seasonId==null||scope(e).seasonId===seasonId)&&(scope(e).fixtureDivision==null||scope(e).fixtureDivision===division)&&(scope(e).stage==null||scope(e).stage===stage)&&(scope(e).scheduledStartAt==null||scope(e).scheduledStartAt<=asOf));
 const seen=new Map(),matches=new Set(),duplicates=new Set();
 for(const e of selected){if(seen.has(e.eventId)){duplicates.add(seen.get(e.eventId));duplicates.add(e.matchId);}if(matches.has(e.matchId))duplicates.add(e.matchId);seen.set(e.eventId,e.matchId);matches.add(e.matchId);}
 let eventsCounted=0;
 for(const e of selected){
  const s=scope(e),v=byEvent.get(e.eventId);
  if(duplicates.has(e.matchId)||duplicateReviews.has(e.eventId)){add("usage_duplicate_source",e.eventId);continue;}
  if(e.issues?.includes("competition_correction_held")){add("competition_correction_held",e.eventId);continue;}
  const ep=activeAt(policies,s.scheduledStartAt),er=activeAt(rosters,s.scheduledStartAt);
  if(s.seasonId!==seasonId||s.fixtureDivision!==division||s.stage!==stage||!v||v.policyRevision!==ep?.revision||v.rosterRevision!==er?.revision){add("usage_review_missing_or_stale",e.eventId);continue;}
  let allocation;
  try{allocation=validateRecordedUsage(e,ep,er,v);}catch{add("usage_review_invalid",e.eventId);continue;}
  eventsCounted++;
  for(const x of allocation.players){
   const person=personal.get(x.tmidNumber)??{tmidNumber:x.tmidNumber,playedMatches:0,ncpCharges:0};
   if(allocation.kind==="played")person.playedMatches++;else person.ncpCharges++;
   personal.set(x.tmidNumber,person);
  }
  const covered=allocation.schema==="zenith.covered-slot-allocation.v1";
  for(const x of covered?allocation.charges:allocation.players){
   const slot=slots.get(scopeKey(x.franchiseKey,x.slotKey)),at=slot?.history.find(a=>a.rosterRevision===er.revision);
   if(!slot||!at||(!covered&&at.occupant!==x.tmidNumber)||!at.known){add("usage_slot_epoch_unconfirmed",e.eventId);continue;}
   slot.lifetimeCharges++;if(at.epoch===slot.epoch)slot.currentEpochCharges++;
  }
 }
 const complete=issues.length===0;
 return {schema:"zenith.usage-ledger.v1",leagueId,seasonId,division,stage,asOf,policyRevision:p?.revision??null,rosterRevision:r?.revision??null,limit:limit??null,complete,eventsCounted,issues,
  players:[...personal.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber),
  slots:[...slots.values()].filter(s=>s.present).map(s=>({franchiseKey:s.teamKey,slotKey:s.slotKey,tmidNumber:s.occupant,epoch:s.epoch,observedLifetimeCharges:s.lifetimeCharges,observedCurrentEpochCharges:s.currentEpochCharges,remaining:complete&&s.known?Math.max(0,limit-s.currentEpochCharges):null,usageAllowed:complete&&s.known&&s.occupant!==null?s.currentEpochCharges<limit:null}))};
}
// Bounded internal view; larger seasons require the Batch 6 materialized feed.
// No automatic permission decision or official ledger write on read.
export async function readUsageLedger(db,{leagueId,seasonId,division,stage,asOf=Math.floor(Date.now()/1000),beforeEventsAt=null}){
 if(![leagueId,seasonId,division,stage].every(text)||!pos(asOf))fail("invalid_usage_scope");
 const rows=async(table,column)=>((await db.prepare("SELECT revision,effective_at,"+column+(table==="season_division_rosters"?",policy_revision":"")+" FROM "+table+" WHERE league_id=? AND season_id=? AND effective_at<=? ORDER BY effective_at LIMIT 201").bind(leagueId,seasonId,asOf).all()).results??[]);
 const [pp,rr]=await Promise.all([rows("season_competition_policies","policy_json"),rows("season_division_rosters","roster_json")]);
 const feed=(await db.prepare("SELECT e.*,v.policy_revision,v.roster_revision,v.allocation_json,v.lineup_revision,l.lineup_json,l.recorded_at AS lineup_recorded_at,(SELECT COUNT(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id) AS source_count,EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id) AS correction_held FROM league_competition_events e LEFT JOIN effective_competition_usage_reviews v ON v.event_id=e.event_id LEFT JOIN competition_match_lineups l ON l.league_id=e.league_id AND l.match_id=e.match_id AND l.revision=v.lineup_revision WHERE e.league_id=? AND (e.season_id=? OR e.season_id IS NULL) AND (e.fixture_division=? OR e.fixture_division IS NULL) AND (e.stage=? OR e.stage IS NULL) AND (e.scheduled_start_at<=? OR e.scheduled_start_at IS NULL) ORDER BY e.event_id LIMIT 201").bind(leagueId,seasonId,division,stage,asOf).all()).results??[];
 const events=feed.filter(e=>beforeEventsAt==null||e.scheduled_start_at==null||e.scheduled_start_at<beforeEventsAt).map(e=>({eventId:e.event_id,matchId:e.match_id,leagueId:e.league_id,sourceKind:e.source_kind,issues:[...(Number(e.source_count)!==1?["multiple_official_sources"]:[]),...(e.correction_held?["competition_correction_held"]:[])],scope:{origin:e.scope_origin,seasonId:e.season_id,fixtureDivision:e.fixture_division,stage:e.stage,roundKey:e.round_key,scheduleVersion:e.schedule_version,scheduledStartAt:e.scheduled_start_at,homeTeamKey:e.home_team_key,awayTeamKey:e.away_team_key}}));
 const reviews=feed.filter(e=>e.allocation_json!=null).map(e=>({eventId:e.event_id,policyRevision:e.policy_revision,rosterRevision:e.roster_revision,allocation:JSON.parse(e.allocation_json),lineup:e.lineup_json?{revision:e.lineup_revision,lineup:JSON.parse(e.lineup_json),recordedAt:e.lineup_recorded_at}:null}));
 return calculateUsageLedger({leagueId,seasonId,division,stage,asOf,events,reviews,policies:pp.map(x=>({revision:x.revision,effectiveAt:x.effective_at,policy:JSON.parse(x.policy_json)})),rosters:rr.map(x=>({revision:x.revision,effectiveAt:x.effective_at,policyRevision:x.policy_revision,roster:JSON.parse(x.roster_json)})),coverageComplete:[pp,rr,feed].every(x=>x.length<=200)});
}

export function validateRecordedUsage(event,p,r,review){
 const saved=review.allocation;
 let allocation;
 if(managedRoster(p,r)){
  if(event.sourceKind==="ncp")allocation=normalizeCoveredNcp(event,p,r,saved.charges);
  else{
   const l=review.lineup;
   if(saved.lineupRevision!==l?.revision||!Array.isArray(saved.players))fail("covered_usage_lineup_unconfirmed");
   const maps=l.lineup.maps.map(m=>({mapIndex:m.mapIndex,tmidNumbers:saved.players.filter(x=>Array.isArray(x.mapIndices)&&x.mapIndices.includes(m.mapIndex)).map(x=>x.tmidNumber)}));
   allocation=normalizeCoveredPlayed(event,p,r,l,maps);
  }
 }else allocation=normalizeUsageAllocation(event,p,r,saved.players.map(x=>x.tmidNumber));
 if(JSON.stringify(saved)!==JSON.stringify(allocation))fail("usage_review_invalid");
 return allocation;
}
