import {managedRoster,validateHistoricalLineup,publishedLineupFields} from "./covered-slot-accounting.js";
// Pure reported-performance facts from official publications, not accepted
// current-run telemetry. Raw fields prevent legacy zero coercion from inventing data.
import {buildParticipantResolver} from "./match-evidence-identity.js";
import {listCompetitionEvents,readCompetitionEvent} from "./league-competition-events.js";
import {readVerifiedMatchReceiptBytes} from "./match-submission-processing.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
const text=v=>typeof v==="string"&&v.length>0;
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>integer(v)&&v>0;
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const uniq=v=>[...new Set(v)].sort();
const scope=e=>({leagueId:e.leagueId,seasonId:e.scope?.seasonId??null,division:e.scope?.fixtureDivision??null,stage:e.scope?.stage??null,roundKey:e.scope?.roundKey??null});
const metric=v=>integer(v)?v:null;
const flag=v=>typeof v==="boolean"?v:null;
const reportedProgress=p=>p?.finished===true||positive(p?.roundPoints)||positive(p?.nbRespawns)||(Array.isArray(p?.respawnTimes)&&p.respawnTimes.length>0)||(Array.isArray(p?.cpTimes)&&p.cpTimes.some(positive));
const blockedMetrics=["currentRunFinishTime","finishPosition","pace","consistency","checkpointSpeed","respawnTimeLoss","validatedFinishRate","validatedDnfRate","performanceGrade","salaryValueGrade"];
export function deriveCompetitionStatistics(event,raw=null){
 const s=scope(event),snapshot=event.snapshot??{},m=snapshot.match??{},teams=[event.scope?.homeTeamKey,event.scope?.awayTeamKey];
 const base={schema:"zenith.competition-statistics-input.v1",eventId:event.eventId,matchId:event.matchId,sourceId:event.sourceId,sourceKind:event.sourceKind,...s,homeTeamKey:teams[0]??null,awayTeamKey:teams[1]??null,quality:"legacy_reported_unvalidated",publicationMethod:event.source?.method??null,verifierStatus:event.source?.verifierStatus??null,sourceRawSha256:event.result?.sourceRawSha256??null,rows:[],mapsSeen:0,mapsCounted:0,roundsSeen:0,roundsCounted:0,issues:[],status:"unresolved"};
 const issues=[...(event.issues??[])],finish=(status,extra={})=>({...base,...extra,status,issues:uniq(issues)});
 if(event.scope?.origin!=="at_source"||![s.leagueId,s.seasonId,s.division,s.stage,s.roundKey,...teams].every(text)||teams[0]===teams[1]||["2v2","3v3"].includes(String(s.division).toLowerCase()))issues.push("statistics_scope_unconfirmed");
 if(event.sourceKind==="ncp")return finish(issues.length?"unresolved":"not_applicable");
 if(event.sourceKind!=="publication")issues.push("statistics_source_unsupported");
 if(m.format!=="2v2"||m.skillDivision!==s.division||m.homeTeamKey!==teams[0]||m.awayTeamKey!==teams[1]||snapshot.rules?.expectedParticipants!==4||!positive(snapshot.resolution?.competitionContext?.policyRevision)||!positive(snapshot.resolution?.competitionContext?.rosterRevision))issues.push("statistics_snapshot_scope_unconfirmed");
 if(event.result?.parserVersion!=="zenith.match-export.v2")issues.push("statistics_parser_unavailable");
 if(!sha(base.sourceRawSha256)||!raw||raw.source==="zenith-recorder"||!Array.isArray(raw.maps))issues.push("statistics_raw_evidence_unavailable");
 if(raw&&(raw.matchId!=null&&raw.matchId!==event.matchId||raw.sessionId!=null&&raw.sessionId!==event.matchId))issues.push("statistics_raw_match_mismatch");
 const maps=Array.isArray(event.result?.maps)?event.result.maps:[];
 base.mapsSeen=maps.length;
 if(!positive(snapshot.rules?.mapCount)||maps.length!==snapshot.rules.mapCount||raw?.maps?.length!==maps.length)issues.push("statistics_map_count_unconfirmed");
 if(issues.length)return finish("unresolved");
 const roster=Array.isArray(snapshot.players)?snapshot.players:[];
 const managed=!!snapshot.competitionPolicy?.rosterManagement,plan=snapshot.resolution?.matchLineup?.lineup;
 if(managed&&(!plan||plan.maps?.length!==maps.length)){issues.push("statistics_managed_lineup_missing");return finish("unresolved");}
 if((!managed&&(roster.length!==6||teams.some(t=>roster.filter(p=>p.franchiseKey===t).length!==3)))||roster.some(p=>!positive(p.tmidNumber)||p.division!==s.division)||new Set(roster.map(p=>p.tmidNumber)).size!==roster.length){issues.push("statistics_roster_unconfirmed");return finish("unresolved");}
 const resolve=buildParticipantResolver(roster,{strict:true});
 for(const [mapIndex,map] of maps.entries()){
  const rmap=raw.maps[mapIndex],mapIssues=[],rows=[],rounds=Array.isArray(map?.rounds)?map.rounds:[];
  base.roundsSeen+=rounds.length;
  if(!text(map?.uid)||map.mapIndex!==mapIndex||rmap?.uid!==map.uid||!Array.isArray(rmap?.rounds)||!rounds.length){issues.push("statistics_map_scope_unconfirmed");continue;}
  const podium=Array.isArray(map.finalPodium)?map.finalPodium:[],rawPodiums=rmap.rounds.filter(r=>r?.isOnPodium===true);
  if(rawPodiums.length!==1){issues.push("statistics_podium_unconfirmed");continue;}
  const rawPodium=Array.isArray(rawPodiums[0].players)?rawPodiums[0].players:[];
  const seenRounds=new Set(),colors=new Map(),franchiseColors=new Map();
  for(const round of rounds){
   const index=round?.roundIndex;
   if(round?.kind!=="scoring"||!integer(index)||seenRounds.has(index)||!Array.isArray(round.players)){mapIssues.push("statistics_round_scope_invalid");continue;}
   seenRounds.add(index);
   const rr=rmap.rounds[index];
   if(!rr||rr.isOnPodium===true||!Array.isArray(rr.players)){mapIssues.push("statistics_raw_round_mismatch");continue;}
   const active=rr.players.filter(reportedProgress),roundRows=[],seen=new Set(),counts=new Map();
   if(active.length!==round.players.length||active.length!==4){mapIssues.push("statistics_round_field_unconfirmed");continue;}
   for(const p of round.players){
    const matches=active.filter(q=>q.name===p.name&&q.team===p.team);
    if(matches.length!==1){mapIssues.push("statistics_raw_participant_mismatch");continue;}
    const q=matches[0],derived=resolve(p,podium),actual=resolve(q,rawPodium);
    const entry=derived.entry;
    if(!entry||!actual.entry||entry.tmidNumber!==actual.entry.tmidNumber||entry.franchiseKey!==actual.entry.franchiseKey||!teams.includes(entry.franchiseKey)||![1,2].includes(q.team)||seen.has(entry.tmidNumber)){mapIssues.push("statistics_identity_unconfirmed");continue;}
    const planned=managed?plan.maps[mapIndex]?.players.find(x=>x.tmidNumber===entry.tmidNumber&&x.franchiseKey===entry.franchiseKey&&x.accountId===(entry.login??entry.accountId)):null;
    if(managed&&!planned){mapIssues.push("statistics_lineup_field_mismatch");continue;}
    seen.add(entry.tmidNumber);counts.set(entry.franchiseKey,(counts.get(entry.franchiseKey)??0)+1);
    if(colors.has(q.team)&&colors.get(q.team)!==entry.franchiseKey||franchiseColors.has(entry.franchiseKey)&&franchiseColors.get(entry.franchiseKey)!==q.team)mapIssues.push("statistics_team_mapping_conflict");
    colors.set(q.team,entry.franchiseKey);franchiseColors.set(entry.franchiseKey,q.team);
    let finished=flag(q.finished),dnf=flag(q.dnf);
    if(finished===true&&dnf===true){finished=null;dnf=null;mapIssues.push("statistics_terminal_flags_conflict");}
    // A missing raw field is unknown, even if the derived parser inserted zero.
    const points=metric(q.roundPoints),respawns=metric(q.nbRespawns);
    if(points!==null&&points!==p.roundPoints||respawns!==null&&respawns!==p.respawns||finished!==null&&finished!==p.finished||dnf!==null&&dnf!==p.dnf)mapIssues.push("statistics_raw_metric_mismatch");
    roundRows.push({mapIndex,mapUid:map.uid,roundIndex:index,tmidNumber:entry.tmidNumber,franchiseKey:entry.franchiseKey,slotKey:planned?.activeSlotKey??entry.slotKey??null,reportedFinished:finished,reportedDnf:dnf,reportedPoints:points,reportedRespawns:respawns});
   }
   if(teams.some(t=>counts.get(t)!==2)||roundRows.length!==4)mapIssues.push("statistics_round_field_unconfirmed");
   rows.push(...roundRows);
  }
  // Fail the entire map when identity, field, or source alignment is ambiguous.
  if(mapIssues.length){issues.push(...mapIssues);continue;}
  base.mapsCounted++;base.roundsCounted+=rounds.length;base.rows.push(...rows);
 }
 return finish(issues.length?(base.rows.length?"partial":"unresolved"):"reported");
}
export async function readCompetitionStatisticsPage(db,bucket,args){
 const page=await listCompetitionEvents(db,args),statistics=[];
 for(const d of page.events){
  try{
   const e=await readCompetitionEvent(db,bucket,{leagueId:args.leagueId,eventId:d.eventId});
   let raw=null;
   if(e.sourceKind==="publication"&&e.scope.origin==="at_source"&&positive(e.scope.scheduledStartAt)&&!e.issues.length){
    const p=await getSeasonCompetitionPolicy(db,e.leagueId,e.scope.seasonId,e.scope.scheduledStartAt),r=await getSeasonDivisionRoster(db,e.leagueId,e.scope.seasonId,e.scope.scheduledStartAt);
    const reference=e.snapshot?.resolution?.competitionContext;
    if(!p||!r||reference?.policyRevision!==p.revision||reference?.rosterRevision!==r.revision||r.policyRevision!==p.revision||JSON.stringify(p.policy)!==JSON.stringify(e.snapshot.competitionPolicy))e.issues.push("statistics_historical_reference_unconfirmed");
    else if(managedRoster(p,r)){
     try{
      const frozen=e.snapshot.resolution?.matchLineup;
      const row=await db.prepare("SELECT revision,lineup_json,recorded_at FROM competition_match_lineups WHERE league_id=? AND match_id=? AND revision=?").bind(e.leagueId,e.matchId,frozen?.revision??0).first();
      if(!row)throw Error("missing");
      const review={revision:row.revision,lineup:JSON.parse(row.lineup_json),recordedAt:row.recorded_at};
      validateHistoricalLineup(e,p,r,review);publishedLineupFields(e,review);
     }catch{e.issues.push("statistics_historical_lineup_mismatch");}
    }
    else{
     const historical=r.roster.groups.filter(g=>g.division===e.scope.fixtureDivision&&[e.scope.homeTeamKey,e.scope.awayTeamKey].includes(g.franchiseKey)).flatMap(g=>g.players.map(x=>JSON.stringify([x.tmidNumber,g.franchiseKey,x.accountId,x.slotKey??null])));
     const frozen=(e.snapshot.players??[]).map(x=>JSON.stringify([x.tmidNumber,x.franchiseKey,x.login??x.accountId,x.slotKey??null]));
     if(JSON.stringify(historical.sort())!==JSON.stringify(frozen.sort()))e.issues.push("statistics_historical_roster_mismatch");
    }
    if(!e.issues.length&&sha(e.result?.sourceRawSha256)){
     const receipt=await db.prepare("SELECT submission_id,raw_object_key,raw_byte_length,content_sha256 FROM match_replay_submissions WHERE league_id=? AND match_id=? AND submission_id=?").bind(e.leagueId,e.matchId,e.source.sourceSubmissionId).first();
     if(!receipt||receipt.content_sha256!==e.result.sourceRawSha256)e.issues.push("statistics_raw_source_mismatch");
     else{
      const data=await readVerifiedMatchReceiptBytes(bucket,receipt,{leagueId:e.leagueId,matchId:e.matchId,seasonId:e.scope.seasonId});
      if(data.integrity!=="verified")e.issues.push("statistics_raw_integrity_"+data.integrity);
      else raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data.bytes));
     }
    }
   }
   statistics.push(deriveCompetitionStatistics(e,raw));
  }catch(error){
   const code=error?.message;
   statistics.push({schema:"zenith.competition-statistics-input.v1",eventId:d.eventId,matchId:d.matchId,sourceKind:d.sourceKind,sourceId:d.sourceId,...scope(d),status:"unresolved",rows:[],issues:[typeof code==="string"&&/^[a-z0-9_]{1,100}$/.test(code)?code:"statistics_input_unavailable"]});
  }
 }
 return {...page,statistics};
}
function accumulator(key){return {key,matches:new Set(),maps:new Set(),rounds:new Set(),appearances:0,finishes:0,finishSamples:0,dnfs:0,dnfSamples:0,points:0,pointSamples:0,respawns:0,respawnSamples:0};}
function add(a,r,matchId){
 a.matches.add(matchId);a.maps.add(JSON.stringify([matchId,r.mapIndex]));a.rounds.add(JSON.stringify([matchId,r.mapIndex,r.roundIndex]));a.appearances++;
 if(typeof r.reportedFinished==="boolean"){a.finishSamples++;if(r.reportedFinished)a.finishes++;}
 if(typeof r.reportedDnf==="boolean"){a.dnfSamples++;if(r.reportedDnf)a.dnfs++;}
 if(integer(r.reportedPoints)){a.pointSamples++;a.points+=r.reportedPoints;}
 if(integer(r.reportedRespawns)){a.respawnSamples++;a.respawns+=r.reportedRespawns;}
}
function summarize(a){
 const full=n=>n===a.appearances&&n>0,ratio=(v,n)=>n?v/n:null;
 return {key:a.key,matchesObserved:a.matches.size,mapOccurrencesObserved:a.maps.size,scoringRoundsObserved:a.rounds.size,playerRoundAppearances:a.appearances,
  reportedFinishes:a.finishSamples?a.finishes:null,reportedDnfs:a.dnfSamples?a.dnfs:null,reportedPoints:a.pointSamples?a.points:null,reportedRespawns:a.respawnSamples?a.respawns:null,
  reportedFinishFraction:ratio(a.finishes,a.finishSamples),reportedDnfFraction:ratio(a.dnfs,a.dnfSamples),reportedPointsPerAppearance:ratio(a.points,a.pointSamples),reportedRespawnsPerAppearance:ratio(a.respawns,a.respawnSamples),
  coverage:{finish:{known:a.finishSamples,complete:full(a.finishSamples)},dnf:{known:a.dnfSamples,complete:full(a.dnfSamples)},points:{known:a.pointSamples,complete:full(a.pointSamples)},respawns:{known:a.respawnSamples,complete:full(a.respawnSamples)}}};
}
export function calculateCompetitionStatistics({leagueId,seasonId,division,stage,roundKey=null,mapUid=null,inputs,coverageComplete=false}){
 if(![leagueId,seasonId,division,stage].every(text)||roundKey!==null&&!text(roundKey)||mapUid!==null&&!text(mapUid)||!Array.isArray(inputs))throw Error("invalid_statistics_scope");
 const selected=inputs.filter(e=>e?.leagueId===leagueId&&(e.seasonId==null||e.seasonId===seasonId)&&(e.division==null||e.division===division)&&(e.stage==null||e.stage===stage)&&(roundKey==null||e.roundKey==null||e.roundKey===roundKey));
 const eventIds=new Map(),matchIds=new Set(),duplicates=new Set(),issues=[],players=new Map(),teams=new Map(),stints=new Map(),playerMaps=new Map(),teamMaps=new Map();
 for(const e of selected){if(eventIds.has(e.eventId)){duplicates.add(e.matchId);duplicates.add(eventIds.get(e.eventId));}if(matchIds.has(e.matchId))duplicates.add(e.matchId);eventIds.set(e.eventId,e.matchId);matchIds.add(e.matchId);}
 const collect=(map,key,row,matchId)=>{const id=JSON.stringify(key),a=map.get(id)??accumulator(key);add(a,row,matchId);map.set(id,a);};
 let eventsCounted=0,ncpExcluded=0,adminPushEventsCounted=0;
 for(const e of selected){
  if(duplicates.has(e.matchId)){issues.push({eventId:e.eventId,code:"duplicate_statistics_source"});continue;}
  if(e.sourceKind==="ncp"&&e.status==="not_applicable"){ncpExcluded++;continue;}
  if(e.sourceKind!=="publication"||!["reported","partial"].includes(e.status)||e.seasonId!==seasonId||e.division!==division||e.stage!==stage||roundKey!==null&&e.roundKey!==roundKey||!Array.isArray(e.rows)||!positive(e.eventId)||!text(e.matchId)){issues.push({eventId:e.eventId,code:"statistics_event_unresolved"});continue;}
  if(e.status==="partial")issues.push({eventId:e.eventId,code:"statistics_event_partial"});
  const seen=new Set(),valid=e.rows.every(r=>{
   const key=JSON.stringify([r.mapIndex,r.roundIndex,r.tmidNumber]);
   if(seen.has(key)||!integer(r.mapIndex)||!integer(r.roundIndex)||!positive(r.tmidNumber)||!text(r.mapUid)||!text(r.franchiseKey)||![e.homeTeamKey,e.awayTeamKey].includes(r.franchiseKey))return false;
   seen.add(key);return true;
  });
  if(!valid){issues.push({eventId:e.eventId,code:"statistics_duplicate_or_invalid_row"});continue;}
  const rows=e.rows.filter(r=>mapUid===null||r.mapUid===mapUid);
  if(!rows.length)continue;
  eventsCounted++;if(e.publicationMethod==="admin_push")adminPushEventsCounted++;
  for(const r of rows){
   collect(players,r.tmidNumber,r,e.matchId);collect(teams,r.franchiseKey,r,e.matchId);
   collect(stints,[r.tmidNumber,r.franchiseKey],r,e.matchId);collect(playerMaps,[r.tmidNumber,r.mapUid],r,e.matchId);collect(teamMaps,[r.franchiseKey,r.mapUid],r,e.matchId);
  }
 }
 if(!coverageComplete)issues.push({eventId:null,code:"statistics_coverage_incomplete"});
 const summaries=map=>[...map.values()].map(summarize).sort((a,b)=>JSON.stringify(a.key).localeCompare(JSON.stringify(b.key)));
 return {schema:"zenith.competition-statistics.v1",leagueId,seasonId,division,stage,roundKey,mapUid,quality:"legacy_reported_unvalidated",validatedPerformance:false,sourceCoverageComplete:issues.length===0,eventsCounted,ncpExcluded,adminPushEventsCounted,issues,unavailableMetrics:blockedMetrics,players:summaries(players),teams:summaries(teams),playerFranchises:summaries(stints),playerMaps:summaries(playerMaps),teamMaps:summaries(teamMaps)};
}
