import {readCompetitionProjection} from "./competition-projections.js";
import {calculateCompetitionStatistics} from "./competition-statistics.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
import {projectConferenceStandings,readConferenceCalendar} from "./conference-standings.js";

const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
const stages=["regular","playoffs","event"];
const fail=code=>{throw Error(code)};
const statuses=["missing","stale","building","failed"];
const number=x=>typeof x==="number"&&Number.isFinite(x)?x:null;
const MAX_ROWS=500;
const publicSeason=s=>({seasonId:String(s.season_id),name:String(s.name),status:String(s.status)});
const standingsFields=["rank","matches","matchWins","matchLosses","matchDraws","mapWins","mapLosses","mapDraws","mapDifferential","matchDifferential","leaguePoints","ncpForfeits","ncpReceived"];
const statFields=["matchesObserved","mapOccurrencesObserved","scoringRoundsObserved","playerRoundAppearances","reportedFinishes","reportedDnfs","reportedPoints","reportedRespawns","reportedFinishFraction","reportedDnfFraction","reportedPointsPerAppearance","reportedRespawnsPerAppearance"];
const fields=(row,keys)=>Object.fromEntries(keys.map(k=>[k,number(row[k])]));
const rows=(v,validate)=>{if(!Array.isArray(v)||v.length>MAX_ROWS||v.some(r=>!validate(r)))fail("statistics_projection_invalid");return v;};
const matchesScope=(v,s,schema)=>v?.schema===schema&&v.leagueId===s.leagueId&&v.seasonId===s.seasonId&&v.division===s.division&&v.stage===s.stage;

async function visibleSeason(db,leagueId,seasonId){
 if(!key(seasonId))fail("invalid_statistics_scope");
 const s=await db.prepare("SELECT season_id,name,status FROM seasons WHERE league_id=? AND season_id=? AND status IN ('registration','active','closed','archived')").bind(leagueId,seasonId).first();
 if(!s)fail("statistics_scope_unavailable");
 return s;
}
export async function readStatisticsCatalog(db,leagueId,seasonId=null,{policy=getSeasonCompetitionPolicy}={}){
 if(!key(leagueId))fail("invalid_statistics_scope");
 const list=(await db.prepare("SELECT season_id,name,status FROM seasons WHERE league_id=? AND status IN ('registration','active','closed','archived') ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'registration' THEN 1 ELSE 2 END, starts_at DESC, season_id LIMIT 64").bind(leagueId).all()).results??[];
 const selected=seasonId===null?list[0]:await visibleSeason(db,leagueId,seasonId);
 const p=selected?await policy(db,leagueId,selected.season_id,Math.floor(Date.now()/1000)):null;
 return {schema:"zenith.statistics-catalog.v1",seasons:list.map(publicSeason),seasonId:selected?.season_id??null,divisions:(p?.policy?.divisions??[]).filter(key),stages:[...stages]};
}

export async function readLeagueStatistics(db,s,{projection=readCompetitionProjection,policy=getSeasonCompetitionPolicy,calendar=readConferenceCalendar}={}){
 if(![s.leagueId,s.seasonId,s.division].every(key)||!stages.includes(s.stage))fail("invalid_statistics_scope");
 await visibleSeason(db,s.leagueId,s.seasonId);
 const p=await policy(db,s.leagueId,s.seasonId,Math.floor(Date.now()/1000));
 if(!p?.policy?.divisions?.includes(s.division))fail("statistics_scope_unavailable");
 const snap=await projection(db,s);
 const base={schema:"zenith.league-statistics.v1",seasonId:s.seasonId,division:s.division,stage:s.stage};
 if(snap.status!=="ready")return {...base,status:statuses.includes(snap.status)?snap.status:"unavailable",data:null};
 const st=snap.data?.standings,stats=snap.data?.statistics;
 if(!matchesScope(st,s,"zenith.standings.v1")||!matchesScope(stats,s,"zenith.competition-statistics.v1")||!Number.isSafeInteger(snap.asOf))fail("statistics_projection_invalid");
 const teamRows=rows(st.rows,r=>key(r?.teamKey)),players=rows(stats.players,r=>Number.isSafeInteger(r?.key)&&r.key>0),teams=rows(stats.teams,r=>key(r?.key));
 const teamKeys=[...new Set([...teamRows.map(r=>r.teamKey),...teams.map(r=>r.key)])];
 const ids=players.map(r=>r.key);
 if(new Set(ids).size!==ids.length||new Set(teamRows.map(r=>r.teamKey)).size!==teamRows.length)fail("statistics_projection_invalid");
 const [franchises,identities,cal]=await Promise.all([
  db.prepare("SELECT franchise_key,display_name FROM franchises WHERE league_id=? AND franchise_key IN(SELECT value FROM json_each(?))").bind(s.leagueId,JSON.stringify(teamKeys)).all(),
  db.prepare("SELECT tmid_number,tm_name FROM player_records WHERE league_id=? AND tmid_number IN(SELECT value FROM json_each(?))").bind(s.leagueId,JSON.stringify(ids)).all(),
  calendar(db,s)
 ]);
 const names=new Map((franchises.results??[]).map(r=>[r.franchise_key,String(r.display_name)]));
 const drivers=new Map((identities.results??[]).map(r=>[Number(r.tmid_number),String(r.tm_name)]));
 const standing={schema:st.schema,seasonId:s.seasonId,division:s.division,stage:s.stage,complete:st.complete===true,ranked:st.ranked===true&&st.complete===true,
  eventsCounted:number(st.eventsCounted),rows:teamRows.map(r=>({...fields(r,standingsFields),teamKey:r.teamKey,displayName:names.get(r.teamKey)??r.teamKey,rank:st.ranked===true&&st.complete===true?number(r.rank):null}))};
 const conference=projectConferenceStandings(standing,cal);
 // Recheck the projection identity after the other reads. A configuration or
 // source change must not produce a mixed snapshot. No R2 reads or writes.
 const latest=await projection(db,s);
 if(latest.status!=="ready"||latest.jobId!==snap.jobId||latest.generation!==snap.generation||latest.throughEventId!==snap.throughEventId)return {...base,status:"stale",data:null};
 return {...base,status:"ready",asOf:snap.asOf,data:{standings:standing,conferences:conference,statistics:{
  quality:"reported",validatedPerformance:false,sourceCoverageComplete:stats.sourceCoverageComplete===true,eventsCounted:number(stats.eventsCounted),ncpExcluded:number(stats.ncpExcluded),
  players:players.map(r=>({tmidNumber:r.key,displayName:drivers.get(r.key)??"TM"+r.key,...fields(r,statFields)})),
  teams:teams.map(r=>({teamKey:r.key,displayName:names.get(r.key)??r.key,...fields(r,statFields)}))
 }}};
}

const positive=x=>Number.isSafeInteger(x)&&x>0;
const identifier=x=>typeof x==="string"&&x.length>0&&x.length<=256;
const PAGE=20;
const sameSnapshot=(a,b)=>b.status==="ready"&&a.jobId===b.jobId&&a.generation===b.generation&&a.throughEventId===b.throughEventId;
// Active registered identities only; no Discord IDs, membership details or
// private staff information. Historical inactive drivers remain reachable
// from their observed statistics, not by enumerating a private registry.
export async function searchStatisticsPlayers(db,leagueId,search){
 if(!key(leagueId)||typeof search!=="string"||search.trim().length<2||search.trim().length>80)fail("invalid_statistics_scope");
 const q=search.trim(),id=/^(?:TM)?([1-9]\d{0,14})$/i.exec(q);
 const result=await db.prepare("SELECT tmid_number,tm_name FROM player_records WHERE league_id=? AND membership_status='active' AND (tmid_number=? OR instr(lower(tm_name),lower(?))>0) ORDER BY CASE WHEN tmid_number=? THEN 0 ELSE 1 END,tm_name,tmid_number LIMIT 25").bind(leagueId,id?Number(id[1]):-1,q,id?Number(id[1]):-1).all();
 return {schema:"zenith.statistics-player-search.v1",players:(result.results??[]).map(r=>({tmidNumber:Number(r.tmid_number),displayName:String(r.tm_name)}))};
}

export async function readStatisticsPlayer(db,s,{tmidNumber,cursor=null},{projection=readCompetitionProjection,policy=getSeasonCompetitionPolicy}={}){
 if(![s.leagueId,s.seasonId,s.division].every(key)||!stages.includes(s.stage)||!positive(tmidNumber))fail("invalid_statistics_scope");
 let before=Number.MAX_SAFE_INTEGER,cursorJob=null;
 if(cursor!==null){
  const m=typeof cursor==="string"&&/^([A-Za-z0-9_-]{1,96}):([1-9]\d{0,15})$/.exec(cursor);
  if(!m||!positive(Number(m[2])))fail("invalid_statistics_scope");
  cursorJob=m[1];before=Number(m[2]);
 }
 await visibleSeason(db,s.leagueId,s.seasonId);
 const p=await policy(db,s.leagueId,s.seasonId,Math.floor(Date.now()/1000));
 if(!p?.policy?.divisions?.includes(s.division))fail("statistics_scope_unavailable");
 const [snap,identity]=await Promise.all([projection(db,s),db.prepare("SELECT tm_name,membership_status FROM player_records WHERE league_id=? AND tmid_number=?").bind(s.leagueId,tmidNumber).first()]);
 const base={schema:"zenith.statistics-player.v1",seasonId:s.seasonId,division:s.division,stage:s.stage,tmidNumber};
 const unavailable=status=>{
  if(identity?.membership_status!=="active")fail("statistics_scope_unavailable");
  return {...base,status,displayName:String(identity.tm_name),data:null};
 };
 if(snap.status!=="ready")return unavailable(statuses.includes(snap.status)?snap.status:"unavailable");
 if(cursorJob!==null&&cursorJob!==snap.jobId)return unavailable("stale");
 const stats=snap.data?.statistics;
 if(!matchesScope(stats,s,"zenith.competition-statistics.v1")||!positive(snap.asOf)||!key(snap.jobId))fail("statistics_projection_invalid");
 const observed=rows(stats.players,r=>positive(r?.key)).filter(r=>r.key===tmidNumber);
 if(observed.length>1)fail("statistics_projection_invalid");
 if(!observed.length&&identity?.membership_status!=="active")fail("statistics_scope_unavailable");
 const displayName=identity?String(identity.tm_name):"TM"+tmidNumber;
 if(!observed.length){
  if(!sameSnapshot(snap,await projection(db,s)))return {...base,status:"stale",displayName,data:null};
  return {...base,status:"ready",displayName,asOf:snap.asOf,data:{sourceCoverageComplete:stats.sourceCoverageComplete===true,summary:null,franchises:[],maps:[],history:[],nextCursor:null}};
 }
 const scoped=(input,valid)=>{
  if(!Array.isArray(input))fail("statistics_projection_invalid");
  return rows(input.filter(r=>Array.isArray(r?.key)&&r.key[0]===tmidNumber),r=>r.key.length===2&&valid(r.key[1]));
 };
 const stints=scoped(stats.playerFranchises,key),maps=scoped(stats.playerMaps,identifier);
 // Only cached inputs belonging to this exact projection and source scope.
 // Exclude duplicate match inputs (canonical aggregate excludes them too).
 // event_id orders by publication sequence, not actual match completion time.
 const historyResult=await db.prepare(`SELECT e.event_id,e.match_id,e.source_id,e.round_key,e.home_team_key,e.away_team_key,e.scheduled_start_at,i.statistics_json,i.outcome_json
 FROM competition_projection_inputs i JOIN league_competition_events e ON e.event_id=i.event_id
 WHERE i.job_id=? AND e.league_id=? AND e.season_id=? AND e.fixture_division=? AND e.stage=? AND e.scope_origin='at_source' AND e.source_kind='publication' AND e.event_id<? AND e.event_id<=?
 AND json_extract(i.statistics_json,'$.status') IN ('reported','partial')
 AND EXISTS(SELECT 1 FROM json_each(i.statistics_json,'$.rows') r WHERE json_extract(r.value,'$.tmidNumber')=?)
 AND NOT EXISTS(SELECT 1 FROM competition_projection_inputs j JOIN league_competition_events other ON other.event_id=j.event_id WHERE j.job_id=i.job_id AND other.match_id=e.match_id AND j.event_id<>i.event_id)
 ORDER BY e.event_id DESC LIMIT ?`).bind(snap.jobId,s.leagueId,s.seasonId,s.division,s.stage,before,snap.throughEventId,tmidNumber,PAGE+1).all();
 const entries=historyResult.results??[],page=entries.slice(0,PAGE),history=[];
 for(const row of page){
  const input=JSON.parse(row.statistics_json),outcome=JSON.parse(row.outcome_json);
  if(!matchesScope(input,s,"zenith.competition-statistics-input.v1")||input.eventId!==row.event_id||input.matchId!==row.match_id||input.sourceId!==row.source_id||input.homeTeamKey!==row.home_team_key||input.awayTeamKey!==row.away_team_key)fail("statistics_projection_invalid");
  const summary=calculateCompetitionStatistics({...s,inputs:[input],coverageComplete:true});
  const player=summary.players.find(r=>r.key===tmidNumber);
  if(!player)continue;
  const teams=[...new Set(input.rows.filter(r=>r.tmidNumber===tmidNumber).map(r=>r.franchiseKey))];
  // A result is separate from reported performance; only a resolved canonical
  // outcome with exact match and source identity is shown.
  const validOutcome=matchesScope(outcome,s,"zenith.competition-outcome.v1")&&outcome.status==="resolved"&&outcome.sourceKind==="publication"&&outcome.eventId===row.event_id&&outcome.matchId===row.match_id&&outcome.sourceId===row.source_id&&outcome.homeTeamKey===row.home_team_key&&outcome.awayTeamKey===row.away_team_key&&["home","away","draw"].includes(outcome.matchOutcome);
  const result=validOutcome?(outcome.matchOutcome==="draw"?"draw":teams.length===1?((outcome.matchOutcome==="home"?row.home_team_key:row.away_team_key)===teams[0]?"win":"loss"):null):null;
  history.push({matchId:row.match_id,roundKey:row.round_key,scheduledStartAt:number(row.scheduled_start_at),homeTeamKey:row.home_team_key,awayTeamKey:row.away_team_key,teamKey:teams.length===1?teams[0]:null,result,coverageComplete:summary.sourceCoverageComplete,...fields(player,statFields)});
 }
 const franchiseKeys=[...new Set([...stints.map(r=>r.key[1]),...history.flatMap(r=>[r.homeTeamKey,r.awayTeamKey])])];
 const [franchiseNames,mapNames]=await Promise.all([
  db.prepare("SELECT franchise_key,display_name FROM franchises WHERE league_id=? AND franchise_key IN(SELECT value FROM json_each(?))").bind(s.leagueId,JSON.stringify(franchiseKeys)).all(),
  db.prepare("SELECT map_uid,MIN(name) AS name FROM league_maps WHERE league_id=? AND map_uid IN(SELECT value FROM json_each(?)) GROUP BY map_uid").bind(s.leagueId,JSON.stringify(maps.map(r=>r.key[1]))).all()
 ]);
 const names=new Map((franchiseNames.results??[]).map(r=>[r.franchise_key,String(r.display_name)])),mapLabels=new Map((mapNames.results??[]).map(r=>[r.map_uid,String(r.name)]));
 if(!sameSnapshot(snap,await projection(db,s)))return {...base,status:"stale",displayName,data:null};
 return {...base,status:"ready",displayName,asOf:snap.asOf,data:{sourceCoverageComplete:stats.sourceCoverageComplete===true,summary:fields(observed[0],statFields),
  franchises:stints.map(r=>({teamKey:r.key[1],displayName:names.get(r.key[1])??r.key[1],...fields(r,statFields)})),
  maps:maps.map(r=>({mapUid:r.key[1],displayName:mapLabels.get(r.key[1])??r.key[1],...fields(r,statFields)})),
  history:history.map(r=>({...r,homeName:names.get(r.homeTeamKey)??r.homeTeamKey,awayName:names.get(r.awayTeamKey)??r.awayTeamKey})),
  nextCursor:entries.length>PAGE?snap.jobId+":"+page.at(-1).event_id:null
 }};
}
