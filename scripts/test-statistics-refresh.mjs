import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {selectProjectionWork,refreshOneProjection,refreshOneScrim,runStatisticsRefresh} from "../backend/api/src/statistics-refresh.js";
import {readCompetitionProjection} from "../backend/api/src/competition-projections.js";
const now=2000000100;
const leagueId="Zenith";
const scope={leagueId,seasonId:"s1",division:"ML",stage:"regular",effectiveAt:1};
const key=s=>JSON.stringify([s.seasonId,s.division,s.stage]);
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`
 CREATE TABLE seasons(league_id,season_id,status);
 CREATE TABLE verification_config_generations(league_id,generation);
 CREATE TABLE league_competition_events(event_id,league_id);
 CREATE TABLE season_competition_policies(league_id,season_id,effective_at);
 CREATE TABLE season_division_rosters(league_id,season_id,effective_at);
 CREATE TABLE competition_projection_jobs(job_id TEXT PRIMARY KEY,league_id,season_id,division,stage,generation,through_event_id,as_of,status,created_at,cursor,scan_complete,failure_code);
 CREATE TABLE competition_projection_results(job_id,kind,result_json);
 CREATE TABLE current_scrim_statistics_sources(league_id,scrim_id,result_sha256,evidence_revision,review_revision,closed_at);
 CREATE TABLE scrim_statistics_cache(league_id,scrim_id,result_sha256,evidence_revision,review_revision);
 INSERT INTO seasons VALUES('Zenith','s1','active'),('Zenith','s0','closed'),('Other','s1','active');
 INSERT INTO verification_config_generations VALUES('Zenith',1);
 INSERT INTO league_competition_events VALUES(7,'Zenith');
 `);
 sql.exec(readFileSync(new URL("../backend/api/migrations/0122_statistics_refresh_retry.sql",import.meta.url),"utf8"));
 let writes=0;
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>{writes++;return {meta:{changes:sql.prepare(q).run(...args).changes}};}}}}}};
 const insert=(s,id,status="ready",generation=1,asOf=now)=>sql.prepare("INSERT INTO competition_projection_jobs VALUES(?,?,?,?,?,?,?,?,?,?,0,0,NULL)").run(id,s.leagueId,s.seasonId,s.division,s.stage,generation,7,asOf,status,asOf);
 const deps={now,policy:async()=>({effectiveAt:1,policy:{divisions:["ML"]}}),roster:async()=>({effectiveAt:1})};
 return {sql,db,insert,deps,writes:()=>writes};
}
test("selector skips unchanged ready and failed jobs, rotates fairly, picks stale and missing",()=>{
 const scopes=["regular","playoffs","event"].map(stage=>({...scope,stage}));
 const v={generation:1,watermark:7},jobs=new Map(scopes.map(s=>[key(s),{generation:1,through_event_id:7,as_of:now,status:"ready"}]));
 assert.equal(selectProjectionWork(scopes,jobs,new Map(),v,now),null);
 jobs.get(key(scopes[0])).status="failed";assert.equal(selectProjectionWork(scopes,jobs,new Map(),v,now),null);
 const seen=new Set();for(let i=0;i<12;i++){const t=now+i*300;if(Math.floor(t/60)%60!==0)seen.add(selectProjectionWork(scopes,new Map(),new Map(),v,t).scope.stage);}assert.equal(seen.size,3);
 jobs.get(key(scopes[1])).as_of=0;assert.equal(selectProjectionWork(scopes,jobs,new Map(),v,now).scope.stage,"playoffs");
 const version=JSON.stringify([1,7,1]);
 const retries=new Map([[key(scopes[1]),{source_version:version,retry_after:now+100}]]);
 assert.equal(selectProjectionWork(scopes,jobs,retries,v,now),null);
 assert.ok(selectProjectionWork(scopes,jobs,retries,{...v,watermark:8},now));
});
test("projection refresh does no writes for unchanged scopes and processes only one page",async()=>{
 const f=fixture();for(const stage of ["regular","playoffs","event"])f.insert({...scope,stage},stage);
 const deps={...f.deps,start:async()=>assert.fail("unexpected rebuild"),advance:async()=>assert.fail("unexpected advance")};
 assert.deepEqual(await refreshOneProjection(f.db,{},leagueId,deps),{status:"idle"});assert.equal(f.writes(),0);
 f.sql.exec("UPDATE competition_projection_jobs SET status='building' WHERE stage='regular'");
 let calls=0;const r=await refreshOneProjection(f.db,{},leagueId,{...deps,advance:async(_db,_b,a)=>{calls++;assert.equal(a.jobId,"regular");return {status:"building"};}});
 assert.equal(r.status,"building");assert.equal(calls,1);assert.equal(f.writes(),0);
 f.sql.exec("UPDATE competition_projection_jobs SET generation=0 WHERE stage='regular'");
 let starts=0;await refreshOneProjection(f.db,{},leagueId,{...deps,start:async(_db,s)=>{starts++;assert.equal(s.stage,"regular");return {job_id:"new"};},advance:async()=>({status:"ready"})});assert.equal(starts,1);
 f.sql.close();
});
test("failed projection backs off without starving other scopes; new input bypasses retry",async()=>{
 const f=fixture();for(const stage of ["regular","playoffs","event"])f.insert({...scope,stage},stage,"building");
 let a=[];const deps={...f.deps,advance:async(_db,_bucket,x)=>{a.push(x.jobId);throw Error("source");}};
 assert.equal((await refreshOneProjection(f.db,{},leagueId,deps)).status,"retry_deferred");
 assert.equal((await refreshOneProjection(f.db,{},leagueId,deps)).status,"retry_deferred");assert.notEqual(a[0],a[1]);
 const retry=f.sql.prepare("SELECT * FROM statistics_refresh_retries WHERE source_key=?").get(key({...scope,stage:a[0]}));assert.equal(retry.attempts,1);assert.equal(retry.retry_after,now+1800);
 f.sql.close();
});
test("scrim backfill skips cached and cooling items, continues historically, resets on a successor",async()=>{
 const f=fixture();f.sql.exec("INSERT INTO current_scrim_statistics_sources VALUES('Zenith','old','a',1,0,1),('Zenith','next','b',1,0,2),('Zenith','cached','c',1,0,0),('Other','other','x',1,0,0); INSERT INTO scrim_statistics_cache VALUES('Zenith','cached','c',1,0)");
 let a=[];const deps={now,materialize:async(_db,_bucket,x)=>{a.push(x.scrimId);if(x.scrimId==="old")throw Error("corrupt");f.sql.prepare("INSERT INTO scrim_statistics_cache VALUES(?,?,?,1,0)").run(leagueId,x.scrimId,"b");return {status:"materialized"};}};
 assert.equal((await refreshOneScrim(f.db,{},leagueId,deps)).status,"retry_deferred");
 assert.equal((await refreshOneScrim(f.db,{},leagueId,deps)).status,"materialized");
 const before=f.writes();assert.equal((await refreshOneScrim(f.db,{},leagueId,deps)).status,"idle");assert.equal(f.writes(),before);assert.deepEqual(a,["old","next"]);
 f.sql.exec("UPDATE current_scrim_statistics_sources SET result_sha256='successor',review_revision=1 WHERE scrim_id='old'");
 assert.equal((await refreshOneScrim(f.db,{},leagueId,deps)).status,"retry_deferred");assert.equal(a.at(-1),"old");
 assert.equal(f.sql.prepare("SELECT attempts FROM statistics_refresh_retries WHERE source_key='old'").get().attempts,1);
 f.sql.close();
});
test("future-effective policy or roster invalidates ready jobs even without generation change",async()=>{
 const f=fixture(),t=Math.floor(Date.now()/1000);f.insert(scope,"old","ready",1,t-60);
 for(const kind of ["standings","statistics","usage","eligibility"])f.sql.prepare("INSERT INTO competition_projection_results VALUES('old',?,'{}')").run(kind);
 assert.equal((await readCompetitionProjection(f.db,scope)).status,"ready");
 f.sql.prepare("INSERT INTO season_division_rosters VALUES(?,?,?)").run(leagueId,"s1",t-10);
 assert.equal((await readCompetitionProjection(f.db,scope)).status,"stale");
 f.sql.close();
});
test("scheduled refresh explicitly disabled by default, testing isolation, hour reserved and independent failure",async()=>{
 let calls=[];const opts={now:Math.floor(now/3600)*3600+300,projection:async()=>{calls.push("projection");return {status:"idle"};},scrim:async()=>{calls.push("scrim");return {status:"idle"};}};
 const env={OPS_CONTROL_DB:{},RECORDINGS_BUCKET:{},ZENITH_COMPETITION_ENVIRONMENT:"production"};
 assert.equal((await runStatisticsRefresh(env,leagueId,opts)).status,"disabled");
 const enabled={...env,ZENITH_STATISTICS_REFRESH_ENABLED:"true"};
 assert.equal((await runStatisticsRefresh({...enabled,ZENITH_COMPETITION_ENVIRONMENT:"testing"},leagueId,opts)).status,"disabled");
 assert.equal((await runStatisticsRefresh(enabled,leagueId,{...opts,now:Math.floor(now/3600)*3600})).status,"hourly_reserved");assert.deepEqual(calls,[]);
 assert.equal((await runStatisticsRefresh(enabled,leagueId,opts)).status,"ran");assert.deepEqual(calls,["projection","scrim"]);
 const r=await runStatisticsRefresh(enabled,leagueId,{...opts,projection:async()=>{throw Error("test")}});assert.equal(r.projection.status,"unavailable");assert.equal(r.scrim.status,"idle");
});
