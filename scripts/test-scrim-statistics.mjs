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
 return {sql,session,materialize,read};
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
