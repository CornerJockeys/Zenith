import {managedRoster,validateHistoricalLineup,publishedLineupFields} from "./covered-slot-accounting.js";
import {getSeasonDivisionRoster} from "./season-competition-policy.js";
import {buildParticipantResolver} from "./match-evidence-identity.js";
import {normalizeStandingsPolicy} from "./standings-policy.js";
import {listCompetitionEvents,readCompetitionEvent} from "./league-competition-events.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
const positive=v=>Number.isSafeInteger(v)&&v>0;
const score=v=>Number.isSafeInteger(v)&&v>=0;
const text=v=>typeof v==="string"&&v.length>0;
const outcome=(a,b)=>a>b?"home":b>a?"away":"draw";
const sortedUnique=xs=>[...new Set(xs)].sort();
const sourceScope=e=>({leagueId:e.leagueId,seasonId:e.scope?.seasonId??null,division:e.scope?.fixtureDivision??null,stage:e.scope?.stage??null,roundKey:e.scope?.roundKey??null});
function readPolicy(p){
 try{return normalizeStandingsPolicy(p);}catch{return null;}
}
// Report only the recorded podium score array. Mapping requires stable round
// identities, not home/away ordering, display-name fallback or podium occupants.
export function deriveMapOutcome(map,snapshot,policy,mapIndex){
 const home=snapshot.match?.homeTeamKey,away=snapshot.match?.awayTeamKey;
 const issues=[],add=x=>issues.push(x),mapTeams=new Map(),franchiseColors=new Map();
 if(!text(home)||!text(away)||home===away)add("map_franchise_scope_invalid");
 const resolve=buildParticipantResolver(snapshot.players??[],{strict:true});
 const rounds=Array.isArray(map?.rounds)?map.rounds:[];
 if(!rounds.length)add("map_scoring_rounds_missing");
 if(map?.mapIndex!=null&&map.mapIndex!==mapIndex)add("map_occurrence_mismatch");
 if(!text(map?.uid))add("map_uid_missing");
 const seenRounds=new Set();
 for(const r of rounds){
  if(r?.kind!=="scoring"||!Number.isSafeInteger(r.roundIndex)||r.roundIndex<0||seenRounds.has(r.roundIndex)){add("map_round_scope_invalid");continue;}
  seenRounds.add(r.roundIndex);
  if(!Array.isArray(r.players)||!r.players.length){add("map_round_players_missing");continue;}
  const seen=new Set(),counts=new Map();
  for(const player of r.players){
   const {entry}=resolve(player,Array.isArray(map.finalPodium)?map.finalPodium:[]);
   if(!entry||!positive(entry.tmidNumber)||![home,away].includes(entry.franchiseKey)||![1,2].includes(player.team)){add("map_team_identity_unconfirmed");continue;}
   if(seen.has(entry.tmidNumber)){add("map_duplicate_participant");continue;}
   seen.add(entry.tmidNumber);
   counts.set(entry.franchiseKey,(counts.get(entry.franchiseKey)??0)+1);
   if(mapTeams.has(player.team)&&mapTeams.get(player.team)!==entry.franchiseKey||franchiseColors.has(entry.franchiseKey)&&franchiseColors.get(entry.franchiseKey)!==player.team){add("map_team_mapping_conflict");continue;}
   mapTeams.set(player.team,entry.franchiseKey);franchiseColors.set(entry.franchiseKey,player.team);
  }
  if([home,away].some(t=>(counts.get(t)??0)!==2))add("map_round_field_unconfirmed");
 }
 if(mapTeams.size!==2||franchiseColors.size!==2)add("map_team_mapping_unconfirmed");
 const scores=map?.finalTeamScores;
 // Current legacy adapter only supports an explicit three-entry, 1/2 indexed
 // team score array. Other formats require an approved adapter, not a guess.
 if(!Array.isArray(scores)||scores.length!==3||scores[0]!==0||!score(scores[1])||!score(scores[2]))add("map_reported_scores_unknown");
 const complete=issues.length===0;
 const homeScore=complete?scores[franchiseColors.get(home)]:null,awayScore=complete?scores[franchiseColors.get(away)]:null;
 const reportedWinner=complete?outcome(homeScore,awayScore):null;
 if(reportedWinner==="draw"&&policy&&policy.allowMapDraws!==true)add("map_draw_not_allowed");
 return {mapIndex,uid:map?.uid??null,homeScore,awayScore,reportedWinner,outcome:issues.length===0&&policy?.mapOutcome==="reported_team_scores"?reportedWinner:null,issues:sortedUnique(issues)};
}
export function deriveCompetitionOutcome(event,{ncpPolicy=null,ncpPolicyRevision=null}={}){
 const scope=sourceScope(event),home=event.scope?.homeTeamKey,away=event.scope?.awayTeamKey;
 const base={schema:"zenith.competition-outcome.v1",eventId:event.eventId,matchId:event.matchId,sourceId:event.sourceId,sourceKind:event.sourceKind,...scope,homeTeamKey:home??null,awayTeamKey:away??null,policyRevision:null,policy:null,maps:[],mapWins:null,matchOutcome:null,issues:[],status:"unresolved"};
 const issues=[...(event.issues??[])];
 if(event.scope?.origin!=="at_source"||![scope.seasonId,scope.stage,scope.division,scope.roundKey,home,away].every(text)||home===away||["2v2","3v3"].includes(String(scope.division).toLowerCase()))issues.push("competition_scope_unconfirmed");
 if(event.sourceKind==="ncp"){
  const policy=readPolicy(ncpPolicy);base.policy=policy;base.policyRevision=ncpPolicyRevision;
  if(!positive(ncpPolicyRevision)||!policy||policy.ncpOutcome!=="match_forfeit_no_maps")issues.push("ncp_standings_policy_unconfigured");
  const penalized=event.source?.penalizedTeamKey;
  if(![home,away].includes(penalized))issues.push("ncp_penalized_team_unknown");
  // NCP never fabricates raced maps, scores or personal performance.
  return {...base,penalizedTeamKey:penalized??null,issues:sortedUnique(issues),status:issues.length?"unresolved":"resolved",matchOutcome:issues.length?null:penalized===home?"away":"home"};
 }
 if(event.sourceKind!=="publication")return {...base,issues:sortedUnique([...issues,"competition_source_unsupported"])};
 const snapshot=event.snapshot??{},p=snapshot.competitionPolicy,policy=readPolicy(p?.standings);
 base.policy=policy;base.policyRevision=snapshot.resolution?.competitionContext?.policyRevision??null;
 if(!policy)issues.push("standings_policy_unconfigured");
 if(!positive(base.policyRevision)||p?.format!=="2v2"||snapshot.match?.format!=="2v2"||snapshot.match?.skillDivision!==scope.division||snapshot.rules?.expectedParticipants!==4||!p?.divisions?.includes(scope.division)||snapshot.match?.homeTeamKey!==home||snapshot.match?.awayTeamKey!==away)issues.push("standings_snapshot_scope_unconfirmed");
 // No promotion of observation-only, unknown or older payload formats. This
 // method is an explicitly selected interpretation of an official legacy score,
 // not a claim that its live scoring semantics have passed acceptance.
 if(event.result?.parserVersion!=="zenith.match-export.v2")issues.push("standings_score_adapter_unavailable");
 const maps=Array.isArray(event.result?.maps)?event.result.maps:[];
 if(!positive(snapshot.rules?.mapCount)||maps.length!==snapshot.rules.mapCount)issues.push("standings_map_count_unconfirmed");
 base.maps=maps.map((map,i)=>deriveMapOutcome(map,snapshot,policy,i));
 if(base.maps.some(m=>m.issues.length||m.outcome==null))issues.push("standings_map_outcome_unresolved");
 if(issues.length)return {...base,issues:sortedUnique(issues)};
 const wins={home:base.maps.filter(m=>m.outcome==="home").length,away:base.maps.filter(m=>m.outcome==="away").length,draw:base.maps.filter(m=>m.outcome==="draw").length};
 const result=outcome(wins.home,wins.away);
 if(result==="draw"&&!policy.allowMatchDraws)return {...base,mapWins:wins,issues:["match_draw_not_allowed"]};
 return {...base,mapWins:wins,matchOutcome:result,status:"resolved"};
}
// Bounded, read-only projection input. Batch 6 will own complete scan, durable
// materialization and cursor recovery. An integrity error is an unresolved row.
export async function readCompetitionOutcomePage(db,bucket,args){
 const page=await listCompetitionEvents(db,args);
 const outcomes=[];
 for(const descriptor of page.events){
  try{
   const event=await readCompetitionEvent(db,bucket,{leagueId:args.leagueId,eventId:descriptor.eventId});
   let effective=null;
   if(event.scope.origin==="at_source"&&positive(event.scope.scheduledStartAt))effective=await getSeasonCompetitionPolicy(db,args.leagueId,event.scope.seasonId,event.scope.scheduledStartAt);
   if(event.sourceKind==="publication"&&(!effective||effective.revision!==event.snapshot?.resolution?.competitionContext?.policyRevision||JSON.stringify(effective.policy)!==JSON.stringify(event.snapshot?.competitionPolicy)))event.issues.push("standings_policy_reference_unconfirmed");
   if(event.sourceKind==="publication"&&effective?.policy.rosterManagement&&!event.issues.length){
    try{
     const r=await getSeasonDivisionRoster(db,event.leagueId,event.scope.seasonId,event.scope.scheduledStartAt);
     const frozen=event.snapshot.resolution?.matchLineup;
     const row=await db.prepare("SELECT revision,lineup_json,recorded_at FROM competition_match_lineups WHERE league_id=? AND match_id=? AND revision=?").bind(event.leagueId,event.matchId,frozen?.revision??0).first();
     if(!row)throw Error("missing");
     const review={revision:row.revision,lineup:JSON.parse(row.lineup_json),recordedAt:row.recorded_at};
     if(!managedRoster(effective,r))throw Error("missing");
     validateHistoricalLineup(event,effective,r,review);publishedLineupFields(event,review);
    }catch{event.issues.push("standings_historical_lineup_mismatch");}
   }
   outcomes.push(deriveCompetitionOutcome(event,{ncpPolicy:effective?.policy.standings??null,ncpPolicyRevision:effective?.revision??null}));
  }catch(error){
   const message=error?.message;
   outcomes.push({schema:"zenith.competition-outcome.v1",eventId:descriptor.eventId,matchId:descriptor.matchId,sourceId:descriptor.sourceId,sourceKind:descriptor.sourceKind,...sourceScope(descriptor),status:"unresolved",issues:[typeof message==="string"&&/^[a-z0-9_]{1,100}$/.test(message)?message:"competition_input_unavailable"]});
  }
 }
 return {...page,outcomes};
}
const blank=teamKey=>({teamKey,matchWins:0,matchLosses:0,matchDraws:0,matches:0,mapWins:0,mapLosses:0,mapDraws:0,ncpForfeits:0,ncpReceived:0,leaguePoints:0,mapDifferential:0,matchDifferential:0,rank:null});
const metricsEqual=(a,b,metrics)=>metrics.every(k=>a[k]===b[k]);
// Full input must be supplied by caller. Never label a partial page as a full
// table. Policy ranking order is explicit; equal metrics retain shared rank.
export function calculateStandings({leagueId,seasonId,division,stage,teams,outcomes,rankingPolicy,coverageComplete=false}){
 const policy=readPolicy(rankingPolicy);
 if(![leagueId,seasonId,division,stage].every(text)||!Array.isArray(teams)||teams.some(t=>!text(t))||new Set(teams).size!==teams.length||!Array.isArray(outcomes))throw Error("invalid_standings_scope");
 const rows=new Map(teams.map(t=>[t,blank(t)])),issues=[],seen=new Map(),matches=new Set(),duplicates=new Set();
 const scoped=outcomes.filter(o=>o?.leagueId===leagueId&&(o.seasonId==null||o.seasonId===seasonId)&&(o.division==null||o.division===division)&&(o.stage==null||o.stage===stage));
 for(const o of scoped){if(seen.has(o.eventId)){duplicates.add(seen.get(o.eventId));duplicates.add(o.matchId);}if(matches.has(o.matchId))duplicates.add(o.matchId);seen.set(o.eventId,o.matchId);matches.add(o.matchId);}
 let counted=0;
 for(const o of scoped){
  if(duplicates.has(o.matchId)){issues.push({eventId:o.eventId,code:"duplicate_match_outcome"});continue;}
  const h=rows.get(o.homeTeamKey),a=rows.get(o.awayTeamKey),p=readPolicy(o.policy);
  if(o.status!=="resolved"||!p||!h||!a||h===a||o.seasonId!==seasonId||o.division!==division||o.stage!==stage||!positive(o.eventId)||!["home","away","draw"].includes(o.matchOutcome)||
    (o.sourceKind==="publication"&&(!o.mapWins||!["home","away","draw"].every(k=>score(o.mapWins[k]))))||
    (o.sourceKind==="ncp"&&(o.mapWins!==null||o.matchOutcome==="draw"||p.ncpOutcome!=="match_forfeit_no_maps"))||!["ncp","publication"].includes(o.sourceKind)){issues.push({eventId:o.eventId,code:"standings_outcome_unresolved"});continue;}
  const result=o.matchOutcome,win=result==="home"?h:result==="away"?a:null,loss=result==="home"?a:result==="away"?h:null;
  h.matches++;a.matches++;counted++;
  if(win){win.matchWins++;loss.matchLosses++;win.leaguePoints+=p.points.win;loss.leaguePoints+=p.points.loss;}else{h.matchDraws++;a.matchDraws++;h.leaguePoints+=p.points.draw;a.leaguePoints+=p.points.draw;}
  if(o.sourceKind==="ncp"){loss.ncpForfeits++;win.ncpReceived++;}
  else{h.mapWins+=o.mapWins.home;h.mapLosses+=o.mapWins.away;a.mapWins+=o.mapWins.away;a.mapLosses+=o.mapWins.home;h.mapDraws+=o.mapWins.draw;a.mapDraws+=o.mapWins.draw;}
 }
 for(const r of rows.values()){r.mapDifferential=r.mapWins-r.mapLosses;r.matchDifferential=r.matchWins-r.matchLosses;}
 if(!coverageComplete)issues.push({eventId:null,code:"standings_coverage_incomplete"});
 if(!policy)issues.push({eventId:null,code:"standings_ranking_policy_unconfigured"});
 const complete=issues.length===0;
 const result=[...rows.values()].sort((a,b)=>{
  if(complete)for(const k of policy.ranking){if(a[k]!==b[k])return b[k]-a[k];}
  return a.teamKey.localeCompare(b.teamKey);
 });
 if(complete)for(let i=0;i<result.length;i++)result[i].rank=i>0&&metricsEqual(result[i-1],result[i],policy.ranking)?result[i-1].rank:i+1;
 return {schema:"zenith.standings.v1",leagueId,seasonId,division,stage,complete,ranked:complete,eventsCounted:counted,issues,rows:result};
}
