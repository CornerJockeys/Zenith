import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {competitionEnvironment,isolatedTestBindings} from "../backend/api/src/competition-environment.js";

const prod={OPS_CONTROL_DB:{},RECORDINGS_BUCKET:{}};
const sandbox={ZENITH_COMPETITION_ENVIRONMENT:"testing",TEST_CONTROL_DB:{},TEST_RECORDINGS_BUCKET:{}};
test("production preserves existing bindings",()=>{
 assert.deepEqual(competitionEnvironment(prod),{mode:"production",db:prod.OPS_CONTROL_DB,bucket:prod.RECORDINGS_BUCKET});
});
test("test resources cannot fall back to production",()=>{
 for(const env of [{...prod,ZENITH_COMPETITION_ENVIRONMENT:"testing"},{...sandbox,TEST_CONTROL_DB:null},{...sandbox,TEST_RECORDINGS_BUCKET:null},{...sandbox,...prod},{...sandbox,OPS_CONTROL_DB:{}},{...sandbox,RECORDINGS_BUCKET:{}}])
 assert.throws(()=>competitionEnvironment(env),/isolated_test_storage_required/);
 assert.throws(()=>competitionEnvironment({ZENITH_COMPETITION_ENVIRONMENT:"typo"}),/invalid_competition_environment/);
});
test("test binding adapter strips unrelated credentials",()=>{
 const env=isolatedTestBindings({...sandbox,DISCORD_BOT_TOKEN:"sentinel",GITHUB_RUNTIME_TOKEN:"sentinel",ZENITH_BOT_SERVICE_TOKEN:"sentinel"});
 assert.equal(env.OPS_CONTROL_DB,sandbox.TEST_CONTROL_DB);
 assert.equal(env.RECORDINGS_BUCKET,sandbox.TEST_RECORDINGS_BUCKET);
 assert.deepEqual(Object.keys(env).sort(),["OPS_CONTROL_DB","RECORDINGS_BUCKET","ZENITH_COMPETITION_ENVIRONMENT"].sort());
 assert.throws(()=>isolatedTestBindings(prod),/test_environment_required/);
});
test("Wrangler uses physically distinct resources and disables test cron",()=>{
 const config=JSON.parse(readFileSync(new URL("../backend/api/wrangler.jsonc",import.meta.url),"utf8"));
 const t=config.env.testing;
 assert.equal(t.name,"zenith-api-test");
 assert.equal(t.vars.ZENITH_COMPETITION_ENVIRONMENT,"testing");
 assert.deepEqual(t.d1_databases.map(x=>x.binding),["TEST_CONTROL_DB"]);
 assert.deepEqual(t.r2_buckets.map(x=>x.binding),["TEST_RECORDINGS_BUCKET"]);
 assert.notEqual(t.d1_databases[0].database_id,config.d1_databases[0].database_id);
 assert.notEqual(t.r2_buckets[0].bucket_name,config.r2_buckets[0].bucket_name);
 assert.deepEqual(t.triggers.crons,[]);
 assert.deepEqual(t.routes,[]);
 assert.deepEqual(config.triggers.crons,["*/5 * * * *"]);
});

import {handleSandboxRecorder} from "../backend/api/src/testing/recorder-auth.js";
test("sandbox routes remain locked until separately commissioned",async()=>{
 const env={...sandbox,TM_OPS_SESSION_SIGNING_SECRET:"production-secret-not-to-be-used",DISCORD_BOT_TOKEN:"production-token"};
 const call=(path,raw=env,method="GET",headers={})=>{const url=new URL("https://fixture.invalid"+path);return handleSandboxRecorder(new Request(url,{method,headers}),url,raw,"Zenith");};
 assert.equal((await (await call("/v1/sandbox/health")).json()).commissioned,false);
 assert.equal((await call("/v1/recorder/pairings",env,"POST")).status,503);
 const enabled={...env,TEST_RECORDER_ENABLED:"true",TEST_RECORDER_SIGNING_SECRET:"a".repeat(64),TEST_RECORDER_OPERATOR_TOKEN:"b".repeat(64)};
 assert.equal((await (await call("/v1/sandbox/health",enabled)).json()).commissioned,true);
 for(const path of ["/interactions","/api/activity/token","/v1/auth/sessions","/v1/internal/scrim-intake/register","/v1/players"]){
  assert.equal((await call(path,enabled,"POST")).status,404);
 }
 assert.equal((await call("/v1/sandbox/players/12345/recorder/approve",enabled,"POST",{Authorization:"Bearer production-token"})).status,401);
 assert.equal((await call("/v1/sandbox/players/12345/recorder/approve",enabled,"POST",{Authorization:"Bearer "+"a".repeat(64)})).status,401);
 assert.equal((await call("/v1/sandbox/players/12345/recorder/approve",enabled,"POST",{Authorization:"Bearer "+"b".repeat(64)})).status,400);
 assert.equal((await (await call("/v1/sandbox/health",{...enabled,TEST_RECORDER_OPERATOR_TOKEN:enabled.TEST_RECORDER_SIGNING_SECRET})).json()).commissioned,false);
});

import {DatabaseSync} from "node:sqlite";
import {readdirSync} from "node:fs";
test("sandbox fixtures and repeat runs use actual migrated schema and preserve prior sessions",async()=>{
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../backend/api/migrations/",import.meta.url);
 for(const file of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())sql.exec(readFileSync(new URL(file,dir),"utf8"));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)??null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return {meta:sql.prepare(query).run(...args)};}};}};},async batch(stmts){sql.exec("BEGIN");try{const out=[];for(const s of stmts)out.push(await s.run());sql.exec("COMMIT");return out;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 const raw={...sandbox,TEST_CONTROL_DB:db,TEST_RECORDER_ENABLED:"true",TEST_RECORDER_SIGNING_SECRET:"a".repeat(64),TEST_RECORDER_OPERATOR_TOKEN:"b".repeat(64)};
 const call=(path,auth=true,confirm=true)=>{const url=new URL("https://fixture.invalid"+path);return handleSandboxRecorder(new Request(url,{method:"POST",headers:{Authorization:"Bearer "+(auth?"b":"a").repeat(64),"X-Zenith-Confirm":String(confirm)}}),url,raw,"Zenith");};
 assert.equal((await call("/v1/sandbox/fixtures/seed",false)).status,401);
 assert.equal((await call("/v1/sandbox/fixtures/seed",true,false)).status,400);
 const first=await call("/v1/sandbox/fixtures/seed");assert.equal(first.status,200);
 const seeded=await first.json();assert.equal(seeded.status,"seeded");assert.equal(seeded.players.length,4);
 assert.equal((await (await call("/v1/sandbox/fixtures/seed")).json()).status,"already_seeded");
 const a=await (await call("/v1/sandbox/fixtures/new-run")).json(),b=await (await call("/v1/sandbox/fixtures/new-run")).json();
 assert.equal(a.status,"created");assert.equal(b.status,"created");assert.notEqual(a.matchId,b.matchId);assert.notEqual(a.scrimId,b.scrimId);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM player_records").get().n,4);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM matches").get().n,3);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM scrim_intake_participants").get().n,12);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 sql.close();
});

import {inspectSandboxEvidence} from "../backend/api/src/testing/evidence.js";
import {rawReplayKey} from "../backend/api/src/replay-r2-archive.js";
test("sandbox inspection is scoped, read-only and distinguishes missing and mismatched archives",async()=>{
 const key=rawReplayKey({leagueId:"Zenith",seasonId:"sandbox-weekend",sessionType:"MATCH",sessionId:"sandbox-match-1",receiptId:"r1"});
 const hash="a".repeat(64);
 let object={size:12,customMetadata:{sha256:hash,receiptId:"r1"}},heads=0;
 const db={prepare(query){assert.match(query,/^SELECT/);return {bind(){return {async first(){return {season_id:"sandbox-weekend",status:"unscheduled"};},async all(){return {results:[{receiptId:"r1",tmid:900001,creditedTeam:"sandbox-home",status:"received",objectKey:key,sha256:hash,byteLength:12}]};}};}};}};
 const env={ZENITH_COMPETITION_ENVIRONMENT:"testing",OPS_CONTROL_DB:db,RECORDINGS_BUCKET:{async head(k){assert.equal(k,key);heads++;return object;}}};
 const inspect=()=>inspectSandboxEvidence(env,"Zenith","matches","sandbox-match-1");
 const a=await inspect();assert.equal(a.receipts[0].integrity,"metadata_matches");assert.equal(Object.hasOwn(a.receipts[0],"objectKey"),false);
 object=null;assert.equal((await inspect()).receipts[0].integrity,"missing");
 object={size:13,customMetadata:{sha256:hash,receiptId:"r1"}};assert.equal((await inspect()).receipts[0].integrity,"metadata_mismatch");
 await assert.rejects(inspectSandboxEvidence(env,"Zenith","matches","production-match"),/invalid_fixture/);
 await assert.rejects(inspectSandboxEvidence({...env,ZENITH_COMPETITION_ENVIRONMENT:"production"},"Zenith","matches","sandbox-match-1"),/test_environment_required/);
 assert.equal(heads,3);
});
