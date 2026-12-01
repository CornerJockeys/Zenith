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
 const shortOperator={...enabled,TEST_RECORDER_OPERATOR_TOKEN:"b".repeat(16)};
 assert.equal((await (await call("/v1/sandbox/health",shortOperator)).json()).commissioned,true);
 assert.equal((await call("/v1/sandbox/fixtures/seed",shortOperator,"POST",{Authorization:"Bearer "+"b".repeat(16)})).status,400);
 assert.equal((await call("/v1/sandbox/fixtures/seed",shortOperator,"POST",{Authorization:"Bearer "+"b".repeat(15)})).status,401);
 for(const invalid of [
  {...shortOperator,TEST_RECORDER_OPERATOR_TOKEN:"b".repeat(15)},
  {...shortOperator,TEST_RECORDER_SIGNING_SECRET:"a".repeat(31)},
  {...shortOperator,TEST_RECORDER_OPERATOR_TOKEN:""},
  {...shortOperator,TEST_RECORDER_ENABLED:"false"}
 ]){
  assert.equal((await (await call("/v1/sandbox/health",invalid)).json()).commissioned,false);
  assert.equal((await call("/v1/recorder/pairings",invalid,"POST")).status,503);
 }
 for(const path of ["/interactions","/api/activity/token","/api/activity/scrims/history","/api/activity/scrims/live","/api/activity/scrims/example/card","/api/activity/scrims/example/context","/api/activity/scrims/example/receipts","/api/activity/matches/example/receipts","/v1/auth/sessions","/v1/internal/scrim-intake/register","/v1/players"]){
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
 const raw={...sandbox,TEST_CONTROL_DB:db,TEST_RECORDER_ENABLED:"true",TEST_RECORDER_SIGNING_SECRET:"a".repeat(64),TEST_RECORDER_OPERATOR_TOKEN:"b".repeat(16)};
 const call=(path,auth=true,confirm=true)=>{const url=new URL("https://fixture.invalid"+path);return handleSandboxRecorder(new Request(url,{method:"POST",headers:{Authorization:"Bearer "+(auth?raw.TEST_RECORDER_OPERATOR_TOKEN:raw.TEST_RECORDER_SIGNING_SECRET),"X-Zenith-Confirm":String(confirm)}}),url,raw,"Zenith");};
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
 const {createRecorderPairing,approveRecorderPairing,redeemRecorderPairing,revokeOwnedRecorderDevice}=await import("../backend/api/src/recorder-pairing.js");
 const env={OPS_CONTROL_DB:db,TM_OPS_SESSION_SIGNING_SECRET:raw.TEST_RECORDER_SIGNING_SECRET};
 const player=sql.prepare("SELECT discord_user_id FROM player_records WHERE tmid_number=900001").get();
 const challenge=await (await createRecorderPairing(env,"Zenith")).json();
 assert.equal((await approveRecorderPairing(env,"Zenith",player.discord_user_id,challenge.userCode)).status,200);
 const redeemed=await redeemRecorderPairing(new Request("https://fixture.invalid",{method:"POST",headers:{Authorization:"Bearer "+challenge.secret}}),env,"Zenith",challenge.pairingId);
 assert.equal(redeemed.status,200);
 const paired=await redeemed.json();
 const context=(kind,id,token=paired.capability)=>{const url=new URL("https://fixture.invalid/v1/recorder/"+kind+"/"+id+"/context");return handleSandboxRecorder(new Request(url,{headers:{Authorization:"Bearer "+token}}),url,raw,"Zenith");};
 assert.equal((await context("matches",a.matchId,"wrong")).status,401);
 const initial=await context("matches",a.matchId);assert.equal(initial.status,200);const initialContext=await initial.json();assert.equal(initialContext.expectedRoom,null);assert.equal(initialContext.manualRoomNumber,null);
 sql.prepare("UPDATE matches SET manual_room_number=? WHERE league_id=? AND match_id=?").run("Room 04","Zenith",a.matchId);
 const manualOnly=await (await context("matches",a.matchId)).json();assert.equal(manualOnly.manualRoomNumber,"Room 04");assert.equal(manualOnly.expectedRoom,null);
 sql.prepare("INSERT INTO match_room_assignments(league_id,match_id,provider,activity_id,internal_room_id,expected_server_login,expected_room_name,join_link,status,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("Zenith",a.matchId,"test-provider","test-activity","test-internal","test-login","Private room","private-join-link","ready",123);
 const response=await (await context("matches",a.matchId)).json();
 assert.deepEqual(response.expectedRoom,{provider:"test-provider",clubId:null,activityId:"test-activity",internalRoomId:"test-internal",serverLogin:"test-login",roomName:"Private room",status:"ready",updatedAt:123});
 assert.equal(response.manualRoomNumber,"Room 04");assert.equal(response.sessionId,a.matchId);assert.equal(response.seasonId,"sandbox-weekend");assert.equal(JSON.stringify(response).includes("private-join-link"),false);
 const scrim=await context("scrims",a.scrimId);assert.equal(scrim.status,200);assert.equal((await scrim.json()).expectedRoom,null);
 assert.equal((await context("matches","not-present")).status,404);
 // Exercise both recorder intake branches, receipt listing, and actual byte verification against migrated D1 schema.
 const objects=new Map();
 raw.TEST_RECORDINGS_BUCKET={
  async head(k){return objects.get(k)??null;},
  async get(k){return objects.get(k)??null;},
  async put(k,bytes,opts){if(objects.has(k))return null;const saved=bytes.slice(0);const object={size:saved.byteLength,customMetadata:opts.customMetadata,async arrayBuffer(){return saved.slice(0);}};objects.set(k,object);return object;}
 };
 for(const [kind,id] of [["matches",a.matchId],["scrims",a.scrimId]]){
  const recordingId=crypto.randomUUID(),events=[
   {sequence:0,kind:"roster_observation",data:{rosterComplete:false,spectatorListAvailable:false,observedPlayers:[{identityKey:"private-test",spectatorStatus:null,requestsSpectate:true,spectateRequestSource:"native_script_player"},{identityKey:"private-test-unavailable",spectatorStatus:null,requestsSpectate:null,spectateRequestSource:"unavailable"}]}},
   {sequence:1,kind:"finish_observation",data:{roundIndex:0,finishTimeMs:28457,roundAssociation:"observed_attempt"}},
   {sequence:2,kind:"capture_stopped",data:{}}
  ];
  const payload=JSON.stringify({source:"zenith-recorder",schemaVersion:1,sessionId:id,recordingId,captureKey:"synthetic",complete:true,eventCount:events.length,events});
  const url=new URL("https://fixture.invalid/v1/recorder/"+kind+"/"+id+"/recordings");
  const upload=()=>handleSandboxRecorder(new Request(url,{method:"POST",headers:{Authorization:"Bearer "+paired.capability,"Content-Type":"application/json","X-Recording-Id":recordingId,"X-Recording-Filename":"test.json","X-Franchise-Key":"sandbox-home"},body:payload}),url,raw,"Zenith");
  const first=await upload();assert.equal(first.status,200,await first.clone().text());
  const ack=await first.json();assert.equal(ack.archived,true);
  assert.deepEqual(await (await upload()).json(),ack);
  const listing=new URL("https://fixture.invalid/v1/sandbox/evidence/"+kind+"/"+id);
  const read=(url,token=raw.TEST_RECORDER_OPERATOR_TOKEN)=>handleSandboxRecorder(new Request(url,{headers:{Authorization:"Bearer "+token}}),url,raw,"Zenith");
  assert.equal((await read(listing,paired.capability)).status,401);
  const list=await read(listing);assert.equal(list.status,200,await list.clone().text());
  const rows=await list.json();assert.equal(rows.receipts.length,1);assert.equal(rows.receipts[0].receiptId,ack.receiptId);assert.equal(rows.receipts[0].integrity,"metadata_matches");
  const verified=await read(new URL(listing.href+"/receipts/"+ack.receiptId));assert.equal(verified.status,200,await verified.clone().text());
  const evidence=await verified.json();assert.equal(evidence.integrity,"bytes_verified");assert.equal(evidence.sha256,ack.sha256);
  assert.equal(evidence.journal.sequenceValid,true);assert.equal(evidence.journal.finishes[0].finishTimeMs,28457);assert.equal(evidence.journal.kinds.roster_observation,1);
  assert.equal(JSON.stringify(evidence).includes("private-test"),false);
 }
 assert.equal(objects.size,2);
 await revokeOwnedRecorderDevice(env,"Zenith",player.discord_user_id,paired.deviceId);
 assert.equal((await context("matches",a.matchId)).status,401);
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

import {verifySandboxReceipt} from "../backend/api/src/testing/evidence.js";
test("sandbox receipt byte verification detects corrupt bodies despite matching R2 metadata",async()=>{
 const key=rawReplayKey({leagueId:"Zenith",seasonId:"sandbox-weekend",sessionType:"SCRIM",sessionId:"sandbox-scrim-1",receiptId:"r1"});
 const root={source:"zenith-recorder",schemaVersion:1,eventCount:3,complete:false,events:[
 {sequence:0,kind:"finish_observation",data:{roundIndex:0,finishTimeMs:28457,roundAssociation:"observed_attempt",accountId:"private-test-identity"}},
 {sequence:1,kind:"player_not_observed",data:{identityKey:"private-test-identity"}},
 {sequence:2,kind:"finish_observation",data:{roundIndex:0,finishTimeMs:30122,roundAssociation:"observed_attempt"}}]};
 const bytes=new TextEncoder().encode(JSON.stringify(root));
 const hash=Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
 let body=bytes.slice().buffer;
 const db={prepare(query){assert.match(query,/^SELECT/);return {bind(...args){assert.deepEqual(args,["Zenith","sandbox-scrim-1","r1"]);return {async first(){return {season_id:"sandbox-weekend",objectKey:key,sha256:hash,byteLength:bytes.length};}};}};}};
 const env={ZENITH_COMPETITION_ENVIRONMENT:"testing",OPS_CONTROL_DB:db,RECORDINGS_BUCKET:{async get(k){assert.equal(k,key);return {size:bytes.length,customMetadata:{sha256:hash,receiptId:"r1"},async arrayBuffer(){return body;}};}}};
 const verify=()=>verifySandboxReceipt(env,"Zenith","scrims","sandbox-scrim-1","r1");
 const result=await verify();assert.equal(result.integrity,"bytes_verified");assert.equal(result.journal.sequenceValid,true);
 assert.deepEqual(result.journal.finishes.map(f=>f.finishTimeMs),[28457,30122]);
 assert.equal(JSON.stringify(result).includes("private-test-identity"),false);
 const corrupt=bytes.slice();corrupt[10]^=1;body=corrupt.buffer;
 assert.equal((await verify()).integrity,"byte_mismatch");
 await assert.rejects(verifySandboxReceipt({...env,ZENITH_COMPETITION_ENVIRONMENT:"production"},"Zenith","scrims","sandbox-scrim-1","r1"),/test_environment_required/);
});
