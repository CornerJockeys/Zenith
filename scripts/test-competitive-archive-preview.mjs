import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {buildMatchStatisticsArchivePreview,buildReviewedScrimArchivePreview,readMatchStatisticsArchivePreview,readReviewedScrimArchivePreview} from "../backend/api/src/competitive-archive-preview.js";
const s={leagueId:"Zenith",seasonId:"S1",division:"ML",stage:"regular"};
function fixture(){
 const e={...s,eventId:4,matchId:"match-4",sourceId:"publication-4",sourceKind:"publication",homeTeamKey:"home",awayTeamKey:"away",roundKey:"week-1"};
 const round={mapIndex:0,mapUid:"mapUid",roundIndex:2,tmidNumber:16,franchiseKey:"home",reportedFinished:false,reportedDnf:true,reportedPoints:0,reportedRespawns:null,displayName:"PRIVATE",discordId:"SECRET"};
 const input={eventId:4,matchId:e.matchId,outcome:{...e,schema:"zenith.competition-outcome.v1",status:"resolved",matchOutcome:"home",mapWins:{home:1,away:0,draw:0},maps:[{mapIndex:0,uid:"mapUid",homeScore:10,awayScore:5,outcome:"home"}]},statistics:{...e,schema:"zenith.competition-statistics-input.v1",status:"reported",rows:[round]}};
 const n={...e,eventId:5,matchId:"match-5",sourceId:"ncp-5",sourceKind:"ncp"};
 const ncp={eventId:5,matchId:n.matchId,outcome:{...n,schema:"zenith.competition-outcome.v1",status:"resolved",matchOutcome:"away",mapWins:null,maps:[]},statistics:{...n,schema:"zenith.competition-statistics-input.v1",status:"not_applicable",rows:[]}};
 const player={key:16,reportedPoints:0,reportedRespawns:null,coverage:{points:{known:1},respawns:{known:0}}};
 const snap={status:"ready",jobId:"job",asOf:100,generation:2,throughEventId:5,data:{standings:{...s,schema:"zenith.standings.v1",complete:true,ranked:true,eventsCounted:2,rows:[{teamKey:"home",rank:1},{teamKey:"away",rank:2}]},statistics:{...s,schema:"zenith.competition-statistics.v1",sourceCoverageComplete:true,quality:"legacy_reported_unvalidated",validatedPerformance:false,eventsCounted:1,ncpExcluded:1,players:[player],teams:[{...player,key:"home"}],playerFranchises:[{...player,key:[16,"home"]}],playerMaps:[{...player,key:[16,"mapUid"]}],teamMaps:[{...player,key:["home","mapUid"]}]}}};
 return {snap,inputs:[input,ncp]};
}
test("archive preview separates NCP, includes scopes, deterministically hashes allowlisted rows",async()=>{
 const {snap,inputs}=fixture();
 const a=await buildMatchStatisticsArchivePreview(s,snap,inputs),b=await buildMatchStatisticsArchivePreview(s,snap,[...inputs].reverse());
 assert.deepEqual(a,b);
 assert.equal(a.manifest.seasonCoverageComplete,false);assert.equal(a.publicationAllowed,false);
 assert.equal(a.manifest.files.length,9);
 assert.match(a.files["matches.csv"],/5,match-5,week-1,home,away,ncp,away,,,\r\n/);
 assert.match(a.files["match_round_players.csv"],/4,match-4,0,mapUid,2,16,home,false,true,0,\r\n/);
 assert.doesNotMatch(JSON.stringify(a),/PRIVATE|SECRET|discordId/);
 for(const f of a.manifest.files)assert.equal(f.sha256,Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(a.files[f.name]))),b=>b.toString(16).padStart(2,"0")).join(""));
});
test("partial/stale/duplicate or unsafe archive data fails closed",async()=>{
 const {snap,inputs}=fixture();
 await assert.rejects(buildMatchStatisticsArchivePreview(s,{...snap,status:"stale"},inputs),/unavailable/);
 await assert.rejects(buildMatchStatisticsArchivePreview(s,snap,[inputs[0]]),/mismatch/);
 await assert.rejects(buildMatchStatisticsArchivePreview(s,snap,[inputs[0],inputs[0]]),/mismatch/);
 const partial=structuredClone(snap);partial.data.statistics.sourceCoverageComplete=false;
 await assert.rejects(buildMatchStatisticsArchivePreview(s,partial,inputs),/incomplete/);
 inputs[0].statistics.rows[0].mapUid="=1+1";
 inputs[0].outcome.maps[0].uid="=1+1";
 await assert.rejects(buildMatchStatisticsArchivePreview(s,snap,inputs),/input_mismatch|unsafe_cell/);
});
function dbOf(sql){return {prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)},async all(){return {results:sql.prepare(query).all(...args)}}}}}}}}
test("read adapter scopes cached input and rejects changed projection or conference revision",async()=>{
 const {snap,inputs}=fixture(),sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE competition_projection_inputs(job_id,event_id,outcome_json,statistics_json);CREATE TABLE league_competition_events(event_id,match_id,league_id,season_id,fixture_division,stage,scope_origin)");
 for(const i of inputs){sql.prepare("INSERT INTO league_competition_events VALUES(?,?,?,?,?,?,?)").run(i.eventId,i.matchId,s.leagueId,s.seasonId,s.division,s.stage,"at_source");sql.prepare("INSERT INTO competition_projection_inputs VALUES(?,?,?,?)").run("job",i.eventId,JSON.stringify(i.outcome),JSON.stringify(i.statistics));}
 const db=dbOf(sql),c={revision:1,source:"saved_calendar",config:{divisions:[{key:s.division,teams:[{key:"home",conference:"Caldera"},{key:"away",conference:"Cold"}]}]}};
 const a=await readMatchStatisticsArchivePreview(db,s,{projection:async()=>snap,calendar:async()=>c});
 assert.match(a.files["conference_standings.csv"],/Caldera,home,1,1/);
 let n=0;await assert.rejects(readMatchStatisticsArchivePreview(db,s,{projection:async()=>++n===1?snap:{...snap,generation:3},calendar:async()=>c}),/source_changed/);
 sql.prepare("UPDATE league_competition_events SET fixture_division='AL' WHERE event_id=4").run();
 await assert.rejects(readMatchStatisticsArchivePreview(db,s,{projection:async()=>snap,calendar:async()=>c}),/mismatch/);sql.close();
});
test("scrim archive exports reviewed competitive cache only, missing exact revision fails",async()=>{
 const sql=new DatabaseSync(":memory:"),now=Math.floor(Date.now()/1000);
 sql.exec("CREATE TABLE current_scrim_statistics_sources(league_id,season_id,scrim_id,queue_key,closed_at,evidence_revision,review_revision,result_sha256,policy); CREATE TABLE scrim_statistics_cache(league_id,scrim_id,result_sha256,evidence_revision,review_revision,players_json)");
 const sha="a".repeat(64),players=[1,2,3,4].map(tmidNumber=>({tmidNumber,points:0,finishes:0,dnfs:1,maps:1,outcome:"draw",displayName:"PRIVATE"}));
 for(const [id,policy] of [["valid","competitive"],["exclude","development"]])sql.prepare("INSERT INTO current_scrim_statistics_sources VALUES(?,?,?,?,?,?,?,?,?)").run("Zenith","S1",id,"queue",now,1,0,sha,policy);
 sql.prepare("INSERT INTO scrim_statistics_cache VALUES(?,?,?,?,?,?)").run("Zenith","valid",sha,1,0,JSON.stringify(players));
 const scope={leagueId:"Zenith",seasonId:"S1",asOf:now},a=await readReviewedScrimArchivePreview(dbOf(sql),scope);
 assert.equal(a.manifest.reviewedScrims,1);assert.equal(a.manifest.scoringVerified,false);assert.equal(a.manifest.seasonCoverageComplete,false);
 assert.doesNotMatch(JSON.stringify(a),/PRIVATE|exclude/);
 const empty=await buildReviewedScrimArchivePreview(scope,[]);assert.equal(empty.manifest.reviewedScrims,0);assert.equal(empty.manifest.seasonCoverageComplete,false);
 sql.prepare("UPDATE current_scrim_statistics_sources SET review_revision=2 WHERE scrim_id='valid'").run();
 await assert.rejects(readReviewedScrimArchivePreview(dbOf(sql),scope),/cache_unavailable/);sql.close();
});
