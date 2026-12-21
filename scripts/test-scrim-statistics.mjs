import {readPersonalStatisticsExport,handlePersonalStatisticsExport} from '../backend/api/src/personal-statistics-export.js';
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {readScrimStatistics} from "../backend/api/src/scrim-statistics.js";
const now=2000000000,hash=id=>String(id).padStart(64,"0");
function setup(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`
 CREATE TABLE seasons(league_id,season_id,status);
 CREATE TABLE scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,status,closed_at,evidence_revision,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_frozen_plans(league_id,scrim_id,plan_sha256);
 CREATE TABLE scrim_scoring_reviews(league_id,scrim_id,result_sha256,evidence_revision,plan_sha256);
 CREATE TABLE current_scrim_review_successors(league_id,scrim_id,revision,review_kind,result_sha256,evidence_revision,plan_sha256);
 CREATE TABLE current_competition_correction_holds(league_id,target_kind,target_id);
 CREATE TABLE scrim_accepted_results(league_id,scrim_id);
 INSERT INTO seasons VALUES('L','S','active'),('L','other','active'),('X','S','active');
 `);
 sql.exec(readFileSync(new URL("../backend/api/migrations/0121_scrim_statistics_cache.sql",import.meta.url),"utf8"));
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)})}}}}};
 function session(id,{league="L",season="S",queue="q",policy="competitive",age=1,cache=true}={}){
  sql.prepare("INSERT INTO scrim_intake_sessions VALUES(?,?,?,?,?,'closed',?,1)").run(league,String(id),season,queue,policy,now-age*86400);
  sql.prepare("INSERT INTO scrim_frozen_plans VALUES(?,?,?)").run(league,String(id),hash(99));
  sql.prepare("INSERT INTO scrim_scoring_reviews VALUES(?,?,?,?,?)").run(league,String(id),hash(id),1,hash(99));
  if(cache)materialize(id,hash(id),0,league);
 }
 function materialize(id,sha=hash(id),rev=0,league="L"){
  const players=[{tmidNumber:1,displayName:"One",points:10,finishes:2,dnfs:1,maps:1,outcome:"win"},{tmidNumber:2,displayName:"Two",points:2,finishes:1,dnfs:2,maps:1,outcome:"loss"}];
  sql.prepare("INSERT INTO scrim_statistics_cache VALUES(?,?,?,?,?,?,?)").run(league,String(id),sha,1,rev,JSON.stringify(players),now);
 }
 const read=(opts={})=>readScrimStatistics(db,{leagueId:"L",seasonId:"S",...opts},{now});
 return {sql,db,session,materialize,read};
}
test("rolling windows, queue and policy separation, profile history and no credit",async()=>{
 const f=setup();f.session(1);f.session(2,{age:10});f.session(3,{age:31,queue:"other"});f.session(4,{policy:"casual"});f.session(5,{policy:"development",cache:false});f.session(6,{league:"X"});f.session(7,{season:"other"});
 let r=await f.read();assert.equal(r.status,"ready");assert.equal(r.players[0].scrims,3);assert.equal(r.players[0].points,30);assert.equal(r.players[0].finishFraction,2/3);assert.equal(r.competitiveCreditAllowed,false);
 assert.equal((await f.read({window:"7d"})).players[0].scrims,1);
 assert.equal((await f.read({window:"30d"})).players[0].scrims,2);
 assert.equal((await f.read({queueKey:"other"})).players[0].scrims,1);
 assert.equal((await f.read({policy:"casual"})).players[0].scrims,1);
 r=await f.read({tmidNumber:1});assert.equal(r.history.length,3);assert.equal(r.history[0].closedAt,now-86400);assert.equal(r.players.length,1);assert.equal("result_sha256" in r.history[0],false);
 assert.deepEqual((await f.read({tmidNumber:999})).players,[]);
 await assert.rejects(f.read({policy:"development"}),/invalid_statistics_scope/);
 assert.throws(()=>f.materialize(5),/scrim_statistics_source_changed/);
});
test("missing cache, correction hold, stale evidence, successor and accepted result",async()=>{
 const f=setup();f.session(1,{cache:false});assert.equal((await f.read()).status,"awaiting_refresh");f.materialize(1);assert.equal((await f.read()).reviewed,1);
 f.sql.exec("INSERT INTO current_competition_correction_holds VALUES('L','scrim','1')");assert.equal((await f.read()).reviewed,0);
 f.sql.exec("DELETE FROM current_competition_correction_holds; UPDATE scrim_intake_sessions SET evidence_revision=2");assert.equal((await f.read()).reviewed,0);
 f.sql.exec("UPDATE scrim_intake_sessions SET evidence_revision=1");
 f.sql.prepare("INSERT INTO current_scrim_review_successors VALUES('L','1',1,'scoring',?,1,?)").run(hash(10),hash(99));
 assert.equal((await f.read()).status,"awaiting_refresh");f.materialize(1,hash(10),1);assert.equal((await f.read()).players[0].scrims,1);
 f.sql.exec("INSERT INTO scrim_accepted_results VALUES('L','1')");assert.equal((await f.read()).reviewed,0);assert.throws(()=>f.materialize(1,hash(11),1),/scrim_statistics_source_changed/);
});
test("empty window and bounded history",async()=>{
 const f=setup();assert.deepEqual((await f.read()).players,[]);
 for(let i=1;i<=52;i++)f.session(i);
 const r=await f.read({tmidNumber:1});assert.equal(r.players[0].scrims,52);assert.equal(r.history.length,50);assert.equal(r.historyTruncated,true);
});

const actorId='10000000000000001';
function exportActors(f){
 f.sql.exec(`CREATE TABLE player_records(league_id,tmid_number,discord_user_id,membership_status);
 INSERT INTO player_records VALUES('L',1,'10000000000000001','active'),('L',2,'10000000000000002','inactive'),('X',1,'10000000000000003','active');`);
}
test('personal scrim export covers more than the viewer history limit, excludes other players, policies and leagues',async()=>{
 const f=setup();try{
  exportActors(f);for(let i=1;i<=52;i++)f.session(i);
  f.session(53,{policy:'casual'});f.session(54,{policy:'development',cache:false});f.session(55,{league:'X'});f.session(56,{season:'other'});
  const args={leagueId:'L',actorDiscordId:actorId,seasonId:'S',kind:'scrim',policy:'competitive'};
  const read=(overrides={})=>readPersonalStatisticsExport(f.db,{...args,...overrides},{now});
  const r=await read();assert.equal(r.rows.length,52);assert.equal(r.tmidNumber,1);assert.equal(r.coverage.seasonCoverageComplete,false);
  assert.ok(r.rows.every(r=>r.reportedPoints===10&&r.outcome==='win'));assert.doesNotMatch(JSON.stringify(r),/players_json|displayName|result_sha256|discord|Two/);
  assert.equal((await read({policy:'casual'})).rows.length,1);
  for(const candidate of [{actorDiscordId:'10000000000000002'},{actorDiscordId:'10000000000000003'},{seasonId:'missing'},{policy:'development'}])await assert.rejects(read(candidate),/personal_export_access_required|personal_export_scope_unavailable|invalid_personal_export_scope/);
  f.session(57,{cache:false});await assert.rejects(read(),/personal_export_source_unavailable/);f.materialize(57);
  f.sql.exec("INSERT INTO current_competition_correction_holds VALUES('L','scrim','1')");
  const next=await read();assert.equal(next.rows.length,52);assert.ok(!next.rows.some(r=>r.scrimId==='1'));
  // Untrusted query cannot select another player or smuggle a duplicate scope.
  const path='https://internal/api/activity/my-statistics-export?kind=scrim&seasonId=S&policy=competitive';
  for(const extra of ['&tmid=2','&actorDiscordId=10000000000000002','&policy=casual'])assert.equal((await handlePersonalStatisticsExport(f.db,new URL(path+extra),'L',actorId)).status,400);
  const empty=await handlePersonalStatisticsExport(f.db,new URL(path),'L',actorId);assert.equal(empty.status,200);assert.equal(empty.headers.get('cache-control'),'no-store');
 }finally{f.sql.close()}
});
test('personal match export filters round rows in SQL and rejects stale or invalid projections',async()=>{
 const f=setup();try{
  exportActors(f);const s={leagueId:'L',seasonId:'S',division:'ML',stage:'regular'};
  f.sql.exec(`CREATE TABLE competition_projection_inputs(job_id,event_id,statistics_json);
 CREATE TABLE league_competition_events(event_id INTEGER PRIMARY KEY,league_id,match_id,source_id,season_id,fixture_division,stage,scope_origin,source_kind,round_key,home_team_key,away_team_key,scheduled_start_at);`);
  const add=(id,matchId='m'+id,leagueId='L',job='job',bad=false)=>{
   const input={schema:'zenith.competition-statistics-input.v1',...s,leagueId,eventId:id,matchId,sourceId:'pub'+id,sourceKind:'publication',homeTeamKey:'a',awayTeamKey:'b',status:'partial',rows:[{tmidNumber:1,franchiseKey:bad?'wrong':'a',mapIndex:0,mapUid:'map-A',roundIndex:1,reportedPoints:0,reportedFinished:false,reportedDnf:null,reportedRespawns:3,private:'hidden'},{tmidNumber:2,franchiseKey:'b',mapIndex:0,mapUid:'map-A',roundIndex:1,reportedPoints:999,reportedFinished:true,reportedDnf:false,reportedRespawns:0}]};
   f.sql.prepare("INSERT INTO league_competition_events VALUES(?,?,?,?,?,'ML','regular','at_source','publication','w1','a','b',100)").run(id,leagueId,matchId,'pub'+id,'S');
   f.sql.prepare('INSERT INTO competition_projection_inputs VALUES(?,?,?)').run(job,id,JSON.stringify(input));
  };
  for(let i=1;i<=23;i++)add(i);add(24,'duplicate');add(25,'duplicate');add(26,'foreign','X');add(27,'other-job','L','old');
  const snap={status:'ready',jobId:'job',generation:1,throughEventId:100,asOf:100,data:{statistics:{...s,schema:'zenith.competition-statistics.v1',sourceCoverageComplete:false}}};
  const options={now,policy:async()=>({revision:1,policy:{divisions:['ML']}}),projection:async()=>snap};
  const args={...s,actorDiscordId:actorId,kind:'match'};
  const read=(override={},opts={})=>readPersonalStatisticsExport(f.db,{...args,...override},{...options,...opts});
  const r=await read();assert.equal(r.rows.length,23);assert.equal(r.coverage.sourceCoverageComplete,false);
  assert.equal(r.rows[0].reportedPoints,0);assert.equal(r.rows[0].reportedFinished,false);assert.equal(r.rows[0].reportedDnf,null);
  assert.doesNotMatch(JSON.stringify(r),/999|hidden|foreign|duplicate|other-job|statistics_json|discord/);
  await assert.rejects(read({division:'AL'}),/personal_export_scope_unavailable/);
  let calls=0;await assert.rejects(read({}, {projection:async()=>({...snap,generation:++calls})}),/personal_export_source_changed/);
  add(28,'bad','L','job',true);await assert.rejects(read(),/personal_export_source_unavailable/);
 }finally{f.sql.close()}
});
test('personal CSV includes coverage even when empty, preserves null/zero, and sanitizes cells',async()=>{
 const {personalStatisticsCsv}=await import('../activity/src/personal-statistics-export.ts');
 const base={schema:'zenith.personal-statistics-export.v1',tmidNumber:1,seasonId:'S',kind:'match',division:'ML',stage:'regular',asOf:100,coverage:{scope:'published_match_projection',sourceCoverageComplete:false,seasonCoverageComplete:false,validatedPerformance:false}};
 const empty=personalStatisticsCsv({...base,rows:[]});assert.equal(empty.trim().split('\r\n').length,2);assert.match(empty,/"coverage"/);
 const csv=personalStatisticsCsv({...base,rows:[{matchId:'m1',mapUid:' =HYPERLINK("bad")',reportedFinished:false,reportedDnf:null,reportedPoints:0,reportedRespawns:null}]});
 assert.match(csv,/"observation"/);assert.match(csv,/"' =HYPERLINK\(""bad""\)"/);assert.match(csv,/"false","","0",""/);
});

test('export caps fail closed rather than returning silently truncated round history',async()=>{
 const f=setup();try{
  exportActors(f);
  f.sql.exec(`CREATE TABLE competition_projection_inputs(job_id,event_id,statistics_json);
 CREATE TABLE league_competition_events(event_id INTEGER PRIMARY KEY,league_id,match_id,source_id,season_id,fixture_division,stage,scope_origin,source_kind,round_key,home_team_key,away_team_key,scheduled_start_at);
 INSERT INTO league_competition_events VALUES(1,'L','m','pub','S','ML','regular','at_source','publication','w1','a','b',100);`);
  const scope={leagueId:'L',seasonId:'S',division:'ML',stage:'regular'},src={schema:'zenith.competition-statistics-input.v1',...scope,eventId:1,matchId:'m',sourceId:'pub',sourceKind:'publication',homeTeamKey:'a',awayTeamKey:'b',status:'reported',rows:Array.from({length:5001},(_,roundIndex)=>({tmidNumber:1,franchiseKey:'a',mapIndex:0,mapUid:'map-A',roundIndex,reportedPoints:0,reportedFinished:false,reportedDnf:null,reportedRespawns:0}))};
  f.sql.prepare('INSERT INTO competition_projection_inputs VALUES(?,?,?)').run('job',1,JSON.stringify(src));
  const projection=async()=>({status:'ready',jobId:'job',generation:1,asOf:100,throughEventId:1,data:{statistics:{schema:'zenith.competition-statistics.v1',...scope,sourceCoverageComplete:true}}});
  await assert.rejects(readPersonalStatisticsExport(f.db,{...scope,kind:'match',actorDiscordId:actorId},{now,projection,policy:async()=>({revision:1,policy:{divisions:['ML']}})}),/personal_export_too_large/);
  const catalog=async()=>({schema:'zenith.statistics-catalog.v1',seasonId:'S',seasons:[],divisions:[],stages:[]});
  assert.equal((await readPersonalStatisticsExport(f.db,{leagueId:'L',actorDiscordId:actorId,kind:'catalog',seasonId:null},{now,catalog})).tmidNumber,1);
  await assert.rejects(readPersonalStatisticsExport(f.db,{leagueId:'L',actorDiscordId:'10000000000000002',kind:'catalog',seasonId:null},{now,catalog}),/personal_export_access_required/);
 }finally{f.sql.close()}
});
