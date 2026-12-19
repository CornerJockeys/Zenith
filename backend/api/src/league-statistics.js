import {readCompetitionProjection} from "./competition-projections.js";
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
