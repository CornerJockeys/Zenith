import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readStatisticsCatalog,readLeagueStatistics} from "../backend/api/src/league-statistics.js";
const scope={leagueId:"Zenith",seasonId:"s",division:"ML",stage:"regular"};
const policy=async()=>({policy:{divisions:["ML","AL"],privateNotes:"secret"}});
const calendar=async()=>({revision:1,source:"published_fixture_calendar",config:{divisions:[{key:"ML",teams:[{key:"a",conference:"Caldera"},{key:"b",conference:"cold"}]}]}});
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE seasons(league_id,season_id,name,status,starts_at);
 INSERT INTO seasons VALUES('Zenith','s','S1','active',1),('Zenith','old','Previous','closed',0),('Zenith','draft','Hidden','planned',2),('Other','foreign','Foreign','active',1);
 CREATE TABLE franchises(league_id,franchise_key,display_name);
 INSERT INTO franchises VALUES('Zenith','a','A Racing'),('Zenith','b','B Racing'),('Other','a','Wrong league');
 CREATE TABLE player_records(league_id,tmid_number,tm_name,discord_user_id);
 INSERT INTO player_records VALUES('Zenith',1,'Driver','secret-id'),('Other',1,'Wrong driver','secret-other');`);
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
 const segment=source.slice(source.indexOf('if(url.pathname==="/api/activity/statistics")'),source.indexOf("const destinationDrafts=",source.indexOf('if(url.pathname==="/api/activity/statistics")')));
 assert.match(segment,/ZENITH_STATISTICS_ENABLED/);assert.match(segment,/request.method!=="GET"/);assert.match(segment,/auth.principal.guildId!==LEAGUE_GUILD_ID/);assert.match(segment,/player\?\.membershipStatus!=="active"/);
 assert.ok(!segment.includes("startCompetitionRebuild"));assert.ok(!segment.includes("advanceCompetitionRebuild"));
 const main=readFileSync(new URL("../activity/src/main.ts",import.meta.url),"utf8");
 assert.match(main,/view.id==='statistics' && context\?\.statisticsEnabled!==true/);
});
