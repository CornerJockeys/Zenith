import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readStatisticsCatalog,readLeagueStatistics,readStatisticsPlayer,searchStatisticsPlayers} from "../backend/api/src/league-statistics.js";
const scope={leagueId:"Zenith",seasonId:"s",division:"ML",stage:"regular"};
const policy=async()=>({policy:{divisions:["ML","AL"],privateNotes:"secret"}});
const calendar=async()=>({revision:1,source:"published_fixture_calendar",config:{divisions:[{key:"ML",teams:[{key:"a",conference:"Caldera"},{key:"b",conference:"cold"}]}]}});
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE seasons(league_id,season_id,name,status,starts_at);
 INSERT INTO seasons VALUES('Zenith','s','S1','active',1),('Zenith','old','Previous','closed',0),('Zenith','draft','Hidden','planned',2),('Other','foreign','Foreign','active',1);
 CREATE TABLE franchises(league_id,franchise_key,display_name);
 INSERT INTO franchises VALUES('Zenith','a','A Racing'),('Zenith','b','B Racing'),('Other','a','Wrong league');
 CREATE TABLE player_records(league_id,tmid_number,tm_name,discord_user_id,membership_status);
 INSERT INTO player_records VALUES('Zenith',1,'Driver','secret-id','active'),('Zenith',2,'New driver','secret-new','active'),('Zenith',3,'Former driver','secret-former','inactive'),('Other',1,'Wrong driver','secret-other','active');`);
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)})}}}}};
 return {db,sql};
}
function snapshot(){
 return {status:"ready",jobId:"job",asOf:100,generation:2,throughEventId:4,data:{
 standings:{schema:"zenith.standings.v1",...scope,complete:true,ranked:true,eventsCounted:1,issues:[{secret:"private"}],rows:[{teamKey:"a",rank:1,matches:1,matchWins:1,leaguePoints:3,secret:"private"},{teamKey:"b",rank:2,matches:1,matchLosses:1,leaguePoints:0}]},
 statistics:{schema:"zenith.competition-statistics.v1",...scope,sourceCoverageComplete:false,eventsCounted:1,ncpExcluded:0,players:[{key:1,reportedPoints:7,reportedDnfs:null,reportedFinishFraction:0,raw:"private"}],teams:[{key:"a",reportedPoints:7,hidden:"private"}],playerMaps:[{raw:"private"}]},
 usage:{private:"secret"},eligibility:{private:"secret"}}};
}
test("catalog is league scoped, hides planned seasons and exposes only permitted division keys",async()=>{
 const {db,sql}=fixture();
 const x=await readStatisticsCatalog(db,"Zenith",null,{policy});
 assert.deepEqual(x.seasons.map(r=>r.seasonId),["s","old"]);assert.equal(x.seasonId,"s");assert.deepEqual(x.divisions,["ML","AL"]);
 await assert.rejects(()=>readStatisticsCatalog(db,"Zenith","draft",{policy}),/statistics_scope_unavailable/);
 await assert.rejects(()=>readStatisticsCatalog(db,"Zenith","foreign",{policy}),/statistics_scope_unavailable/);sql.close();
});
test("ready league stats expose only approved DTO, preserve null versus zero and reuse conference ranks",async()=>{
 const {db,sql}=fixture();const projection=async()=>snapshot();
 const v=await readLeagueStatistics(db,scope,{projection,policy,calendar});
 assert.equal(v.status,"ready");assert.equal(v.data.standings.rows[0].displayName,"A Racing");assert.equal(v.data.conferences.conferences[0].rows[0].conferenceRank,1);
 assert.equal(v.data.statistics.players[0].displayName,"Driver");assert.equal(v.data.statistics.players[0].reportedFinishFraction,0);assert.equal(v.data.statistics.players[0].reportedDnfs,null);
 assert.equal(v.data.statistics.validatedPerformance,false);assert.equal(v.data.statistics.sourceCoverageComplete,false);
 assert.ok(!/private|secret|Wrong|playerMaps|discord_user_id/.test(JSON.stringify(v)));sql.close();
});
test("missing and stale results never expose old data; invalid scope never reads the projection",async()=>{
 const {db,sql}=fixture();
 for(const status of ["missing","building","stale","failed"]){
  const v=await readLeagueStatistics(db,scope,{policy,calendar,projection:async()=>({...snapshot(),status})});assert.equal(v.status,status);assert.equal(v.data,null);
 }
 let reads=0;const projection=async()=>{reads++;return snapshot()};
 await assert.rejects(()=>readLeagueStatistics(db,{...scope,division:"bad"},{policy,calendar,projection}),/statistics_scope_unavailable/);
 await assert.rejects(()=>readLeagueStatistics(db,{...scope,stage:"bad"},{policy,calendar,projection}),/invalid_statistics_scope/);assert.equal(reads,0);
 const race=await readLeagueStatistics(db,scope,{policy,calendar,projection:async()=>({...snapshot(),generation:++reads})});assert.equal(race.status,"stale");assert.equal(race.data,null);
 await assert.rejects(()=>readLeagueStatistics(db,scope,{policy,calendar,projection:async()=>{const v=snapshot();v.data.standings.seasonId="foreign";return v;}}),/statistics_projection_invalid/);
 sql.close();
});
test("Activity route and navigation require flag, league guild and active membership",async()=>{
 const {readFileSync}=await import("node:fs");
 const source=readFileSync(new URL("../backend/api/src/activity-http.js",import.meta.url),"utf8");
 const segment=source.slice(source.indexOf('if(["/api/activity/statistics","/api/activity/statistics/player","/api/activity/statistics/players"].includes(url.pathname))'),source.indexOf("const destinationDrafts=",source.indexOf('if(["/api/activity/statistics","/api/activity/statistics/player","/api/activity/statistics/players"].includes(url.pathname))')));
 assert.match(segment,/ZENITH_STATISTICS_ENABLED/);assert.match(segment,/request.method!=="GET"/);assert.match(segment,/auth.principal.guildId!==LEAGUE_GUILD_ID/);assert.match(segment,/player\?\.membershipStatus!=="active"/);
 assert.ok(!segment.includes("startCompetitionRebuild"));assert.ok(!segment.includes("advanceCompetitionRebuild"));
 const main=readFileSync(new URL("../activity/src/main.ts",import.meta.url),"utf8");
 assert.match(main,/view.id==='statistics' && context\?\.statisticsEnabled!==true/);
});

test("player directory is bounded, league scoped, active only and accepts TMID",async()=>{
 const {db,sql}=fixture();
 assert.deepEqual((await searchStatisticsPlayers(db,"Zenith","driver")).players.map(p=>p.tmidNumber),[1,2]);
 assert.deepEqual((await searchStatisticsPlayers(db,"Zenith","TM2")).players,[{tmidNumber:2,displayName:"New driver"}]);
 await assert.rejects(()=>searchStatisticsPlayers(db,"Zenith"," " ),/invalid_statistics_scope/);
 sql.close();
});
function historyFixture(){
 const {db,sql}=fixture();
 sql.exec(`CREATE TABLE league_maps(league_id,map_uid,name);
 INSERT INTO league_maps VALUES('Zenith','map-A','Alpine'),('Other','map-A','Wrong map');
 CREATE TABLE competition_projection_inputs(job_id,event_id,statistics_json,outcome_json);
 CREATE TABLE league_competition_events(event_id INTEGER PRIMARY KEY,league_id,match_id,source_id,season_id,fixture_division,stage,scope_origin,source_kind,round_key,home_team_key,away_team_key,scheduled_start_at);`);
 const add=(id,matchId="m"+id,leagueId="Zenith",job="job",status="reported")=>{
  const sourceId="pub"+id,common={...scope,leagueId,eventId:id,matchId,sourceId,sourceKind:"publication",homeTeamKey:"a",awayTeamKey:"b"};
  const input={schema:"zenith.competition-statistics-input.v1",...common,status,rows:[{tmidNumber:1,franchiseKey:"a",mapIndex:0,mapUid:"map-A",roundIndex:1,reportedPoints:7,reportedFinished:true,reportedDnf:false,reportedRespawns:null}],private:"secret"};
  const outcome={schema:"zenith.competition-outcome.v1",...common,status:"resolved",matchOutcome:"home",private:"secret"};
  sql.prepare("INSERT INTO league_competition_events VALUES(?,?,?,?,?,'ML','regular','at_source','publication','week-1','a','b',?)").run(id,leagueId,matchId,sourceId,"s",100+id);
  sql.prepare("INSERT INTO competition_projection_inputs VALUES(?,?,?,?)").run(job,id,JSON.stringify(input),JSON.stringify(outcome));
 };
 for(let id=1;id<=23;id++)add(id,"m"+id,"Zenith","job",id===23?"partial":"reported");
 add(24,"duplicate");add(25,"duplicate");add(26,"foreign","Other");add(27,"different-job","Zenith","old");
 const projection=async()=>{
  const v=snapshot();v.throughEventId=100;
  v.data.statistics.playerFranchises=[{key:[1,"a"],reportedPoints:161,private:"secret"},{key:[2,"b"],reportedPoints:1000}];
  v.data.statistics.playerMaps=[{key:[1,"map-A"],reportedPoints:161,private:"secret"},{key:[2,"other-map"],reportedPoints:1000}];
  return v;
 };
 return {db,sql,projection};
}
test("player profile exposes scoped map and franchise aggregates and paginated canonical history",async()=>{
 const {db,sql,projection}=historyFixture();
 const get=cursor=>readStatisticsPlayer(db,scope,{tmidNumber:1,cursor},{policy,projection});
 const first=await get(null);
 assert.equal(first.status,"ready");assert.equal(first.displayName,"Driver");assert.equal(first.data.summary.reportedPoints,7);
 assert.deepEqual(first.data.maps.map(r=>r.displayName),["Alpine"]);assert.deepEqual(first.data.franchises.map(r=>r.displayName),["A Racing"]);
 assert.equal(first.data.history.length,20);assert.equal(first.data.history[0].matchId,"m23");assert.equal(first.data.history[0].coverageComplete,false);
 assert.equal(first.data.history[0].result,"win");assert.equal(first.data.history[0].reportedRespawns,null);
 assert.equal(first.data.nextCursor,"job:4");
 const older=await get(first.data.nextCursor);assert.deepEqual(older.data.history.map(r=>r.matchId),["m3","m2","m1"]);assert.equal(older.data.nextCursor,null);
 assert.ok(!/secret|private|Wrong|duplicate|foreign|different-job/.test(JSON.stringify(first)));sql.close();
});
test("profiles distinguish no observations and stale cursors, reject inaccessible identities",async()=>{
 const {db,sql,projection}=historyFixture();
 const never=await readStatisticsPlayer(db,scope,{tmidNumber:2},{policy,projection});assert.equal(never.status,"ready");assert.equal(never.data.summary,null);
 await assert.rejects(()=>readStatisticsPlayer(db,scope,{tmidNumber:3},{policy,projection}),/statistics_scope_unavailable/);
 await assert.rejects(()=>readStatisticsPlayer(db,scope,{tmidNumber:1,cursor:"bad"},{policy,projection}),/invalid_statistics_scope/);
 const stale=await readStatisticsPlayer(db,scope,{tmidNumber:1,cursor:"old:4"},{policy,projection});assert.equal(stale.status,"stale");assert.equal(stale.data,null);
 const notReady=await readStatisticsPlayer(db,scope,{tmidNumber:1},{policy,projection:async()=>({status:"missing"})});assert.equal(notReady.status,"missing");assert.equal(notReady.data,null);
 let reads=0;const race=await readStatisticsPlayer(db,scope,{tmidNumber:1},{policy,projection:async()=>({...await projection(),generation:++reads})});assert.equal(race.status,"stale");assert.equal(race.data,null);
 sql.close();
});
