import {handleRecorderInstance} from "../backend/api/src/recorder-instance-http.js";
import {readDiscordRecorderValidation,formatDiscordRecorderValidation} from "../backend/api/src/discord-recorder-validation.js";
import {handleRecorderIntake,readRecordingBytes} from "../backend/api/src/recorder-intake-http.js";
import {MAX_REPLAY_BYTES} from "../backend/api/src/replay-r2-archive.js";
import {recorderAuthLimit,pruneRecorderAuthLimits} from "../backend/api/src/recorder-auth-limits.js";
import test from "node:test";
import {handleRecorderCommand} from "../backend/api/src/discord-interactions.js";
import {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID} from "../backend/api/src/discord-platform.js";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {createRecorderPairing,approveRecorderPairing,redeemRecorderPairing,handleRecorderDevice,listRecorderDevices,revokeOwnedRecorderDevice} from "../backend/api/src/recorder-pairing.js";
import {authorizeCapabilityRequest,handleCapabilitySessionRequest} from "../backend/api/src/capability-sessions.js";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,discord_name TEXT,tm_name TEXT,tm_account_id TEXT,tmio_url TEXT,membership_status TEXT,created_at INTEGER,updated_at INTEGER,PRIMARY KEY(league_id,tmid_number)); INSERT INTO player_records VALUES('z',1,'12345','a','a','account-a','','active',1,1),('z',2,'23456','b','b','account-b','','active',1,1);");
 for(const name of ["0018_recorder_pairing.sql","0019_recorder_devices.sql","0020_recorder_auth_limits.sql","0105_recorder_instance_validation.sql"])sql.exec(readFileSync(new URL("../backend/api/migrations/"+name,import.meta.url),"utf8"));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)??null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return {meta:sql.prepare(query).run(...args)};}};}};},
 async batch(statements){sql.exec("BEGIN");try{const results=[];for(const s of statements)results.push(await s.run());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 return {sql,env:{OPS_CONTROL_DB:db,TM_OPS_SESSION_SIGNING_SECRET:"test-only-signing-secret-not-for-production",TM_OPS_SESSION_ISSUER_TOKEN:"test-only-issuer"}};
}
const req=secret=>new Request("https://fixture.invalid/",{method:"POST",headers:{Authorization:"Bearer "+secret}});
async function pair(env){
 const challenge=await (await createRecorderPairing(env,"z")).json();
 assert.equal((await redeemRecorderPairing(req(challenge.secret),env,"z",challenge.pairingId)).status,202);
 assert.equal((await approveRecorderPairing(env,"z","99999",challenge.userCode)).status,403);
 assert.equal((await approveRecorderPairing(env,"z","12345",challenge.userCode)).status,200);
 assert.equal((await approveRecorderPairing(env,"z","23456",challenge.userCode)).status,409);
 assert.equal((await redeemRecorderPairing(req("0".repeat(64)),env,"z",challenge.pairingId)).status,410);
 const response=await redeemRecorderPairing(req(challenge.secret),env,"z",challenge.pairingId);
 assert.equal(response.status,200);
 return {challenge,...await response.json()};
}
test("pairing, lost acknowledgment recovery, scope, renewal and owner-only revocation",async()=>{
 const {sql,env}=fixture(),p=await pair(env);
 assert.equal(p.session.actor.tmid,"TM1");assert.deepEqual(p.session.scopes,["submission.upload"]);
 assert.equal(p.session.deviceId,p.deviceId);
 assert.notEqual(sql.prepare("SELECT credential_hash FROM recorder_devices").get().credential_hash,p.deviceCredential);
 assert.equal((await authorizeCapabilityRequest(req(p.capability),env,"z","submission.upload")).ok,true);
 assert.equal((await authorizeCapabilityRequest(req(p.capability),env,"z","match.manage")).ok,false);
 assert.equal((await authorizeCapabilityRequest(req(p.capability),env,"other","submission.upload")).ok,false);
 const replay=await (await redeemRecorderPairing(req(p.challenge.secret),env,"z",p.deviceId)).json();
 assert.equal(replay.deviceCredential,p.deviceCredential);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM recorder_devices").get().n,1);
 assert.equal((await handleRecorderDevice(req("f".repeat(64)),env,"z",p.deviceId,"renew")).status,401);
 const renewal=await handleRecorderDevice(req(p.deviceCredential),env,"z",p.deviceId,"renew");
 assert.equal(renewal.status,200);
 const renewed=await renewal.json();
 assert.equal((await authorizeCapabilityRequest(req(renewed.capability),env,"z","submission.upload")).ok,true);
 assert.equal((await (await listRecorderDevices(env,"z","23456")).json()).devices.length,0);
 const owned=await (await listRecorderDevices(env,"z","12345")).json();
 assert.equal(owned.devices.length,1);assert.equal(Object.hasOwn(owned.devices[0],"credential_hash"),false);
 assert.equal((await revokeOwnedRecorderDevice(env,"z","23456",p.deviceId)).status,404);
 assert.equal((await revokeOwnedRecorderDevice(env,"z","12345",p.deviceId)).status,200);
 assert.equal((await authorizeCapabilityRequest(req(p.capability),env,"z","submission.upload")).ok,false);
 assert.equal((await authorizeCapabilityRequest(req(renewed.capability),env,"z","submission.upload")).ok,false);
 assert.equal((await handleRecorderDevice(req(p.deviceCredential),env,"z",p.deviceId,"renew")).status,401);
 assert.equal((await handleRecorderDevice(req(p.deviceCredential),env,"z",p.deviceId,"revoke")).status,200);
});
test("expired challenges and changed player binding fail closed",async()=>{
 const {sql,env}=fixture(),p=await pair(env);
 sql.prepare("UPDATE recorder_pairings SET expires_at=1").run();
 assert.equal((await redeemRecorderPairing(req(p.challenge.secret),env,"z",p.deviceId)).status,410);
 sql.prepare("UPDATE player_records SET tm_account_id='changed' WHERE tmid_number=1").run();
 assert.equal((await handleRecorderDevice(req(p.deviceCredential),env,"z",p.deviceId,"renew")).status,401);
 assert.equal((await authorizeCapabilityRequest(req(p.capability),env,"z","submission.upload")).ok,false);
});
test("generic session renewal cannot extend a recorder token",async()=>{
 const {env}=fixture(),p=await pair(env);
 const url=new URL("https://fixture.invalid/v1/auth/session/activity");
 const request=new Request(url,{method:"POST",headers:{Authorization:"Bearer "+p.capability,"Content-Type":"application/json"},body:JSON.stringify({activityType:"interaction"})});
 assert.equal((await handleCapabilitySessionRequest(request,url,env,"z")).status,403);
});

test("recorder rate buckets isolate sources, operations, leagues and time windows",async()=>{
 const {sql,env}=fixture();
 const source=ip=>new Request("https://fixture.invalid/",{headers:{"CF-Connecting-IP":ip}});
 const a=source("192.0.2.1"),b=source("192.0.2.2");
 for(let i=0;i<10;i++)assert.equal(await recorderAuthLimit(a,env,"z","create",1000),null);
 const limited=await recorderAuthLimit(a,env,"z","create",1000);
 assert.equal(limited.status,429);assert.equal(limited.headers.get("Retry-After"),"200");
 assert.equal(await recorderAuthLimit(b,env,"z","create",1000),null);
 assert.equal(await recorderAuthLimit(a,env,"z","renew",1000),null);
 assert.equal(await recorderAuthLimit(a,env,"other","create",1000),null);
 assert.equal(await recorderAuthLimit(a,env,"z","create",1200),null);
 for(const row of sql.prepare("SELECT source_hash FROM recorder_auth_limits").all())assert.match(row.source_hash,/^[0-9a-f]{64}$/);
 await pruneRecorderAuthLimits(env.OPS_CONTROL_DB,2200);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM recorder_auth_limits").get().n,0);
});

test("authenticated scrim delivery preserves original bytes and returns repeatable durable acknowledgment",async()=>{
 const {sql,env}=fixture(),p=await pair(env);
 sql.exec("CREATE TABLE seasons(league_id TEXT,season_id TEXT,PRIMARY KEY(league_id,season_id)); INSERT INTO seasons VALUES('z','s');");
 sql.exec(readFileSync(new URL("../backend/api/migrations/0014_scrim_recording_intake.sql",import.meta.url),"utf8"));
 sql.exec(readFileSync(new URL("../backend/api/migrations/0093_scrim_receipt_provenance.sql",import.meta.url),"utf8"));
 sql.exec("INSERT INTO scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,created_at) VALUES('z','scrim1','s','test','development',1); INSERT INTO scrim_intake_participants VALUES('z','scrim1',1);");
 const objects=new Map();
 let puts=0,fail=true;
 env.RECORDINGS_BUCKET={async head(k){return objects.get(k)??null;},async get(k){const o=objects.get(k);return o?{...o,async arrayBuffer(){return o.bytes.slice(0);}}:null;},async put(k,bytes,opts){if(fail)throw Error("test outage");puts++;assert.equal(opts.onlyIf.get("If-None-Match"),"*");const o={size:bytes.byteLength,customMetadata:opts.customMetadata,bytes:bytes.slice(0)};objects.set(k,o);return o;}};
 const url=new URL("https://fixture.invalid/v1/recorder/scrims/scrim1/recordings");
 // Representative P0-4 journal; the transport must preserve ambiguous observations without normalization.
 const events=[
  ["session_open",{observedRoomId:"test-server",expectedRoomId:null,roomComparison:"unknown",captureAdapter:"mlfeed_v4_poll"}],
  ["round_begin",{mapUid:"school-test",roundIndex:0,partialStart:true,warmupSignal:null}],
  ["player_observation",{mapUid:"school-test",roundIndex:0,accountId:"account-a",displayName:"évidence",checkpointTimes:[0,1234],teamNumber:1,respawnRequests:0,roundPoints:0,finishPosition:null,checkpointSpeedKph:null}],
  ["checkpoint_observation",{identityKey:"account:account-a",checkpointCount:1,checkpointTimeMs:1234,speedKph:288,sampleRaceTimeMs:1220,sampleRaceTimeOffsetMs:-14,sampleAgeMs:14,source:"remote_script_api_nearest_race_clock",speedEstimated:true,serverAuthoritative:false}],
  ["finish_observation",{mapUid:"school-test",roundIndex:0,identityKey:"account:account-a",accountId:"account-a",finishTimeMs:28457,finishPosition:null,checkpointTimes:[0,1234,28457],source:"mlfeed_current_run_terminal_waypoint",attemptObservedInRound:true,finishEvidenceId:"4"}],
  ["finish_score_observation",{mapUid:"school-test",roundIndex:0,identityKey:"account:account-a",finishEvidenceId:"4",roundPoints:3,totalPoints:3}],
  ["player_not_observed",{identityKey:"account:account-a",reason:"not_in_current_feed",lastFinishEvidenceId:"4"}],
  ["finish_observation",{mapUid:"school-test",roundIndex:0,identityKey:"account:account-b",accountId:"account-b",finishTimeMs:30122,finishPosition:null,checkpointTimes:[0,1400,30122],source:"mlfeed_explicit_finish",explicitFinish:true,attemptObservedInRound:true,finishEvidenceId:"7"}],
  ["checkpoint_observation",{identityKey:"account:account-b",checkpointCount:1,checkpointTimeMs:1400,speedKph:null,sampleAgeMs:null,source:"unavailable"}],
  ["respawn_observation",{identityKey:"account:account-b",respawnRequests:1,respawnTimesMs:[900],respawnLossByCheckpointMs:[250]}],
  ["finish_order_observation",{reportedFinishOrder:["login-a","login-b"],competitionModeValidated:false}],
  ["round_interrupted",{mapUid:"school-test",roundIndex:0,boundary:"observation_gap",interrupted:true,officialScoring:null}],
  ["session_observation_end",{reason:"playground_unavailable"}],
  ["capture_stopped",{}]
 ].map(([kind,data],sequence)=>({sequence,kind,capturedAtMs:String(1000+sequence*100),data}));
 const body=JSON.stringify({schemaVersion:1,source:"zenith-recorder",sessionId:"scrim1",captureKey:"synthetic",recordingId:"12345678-1234-8234-8234-123456789abc",complete:true,eventCount:events.length,events});
 const send=(value=body,token=p.capability)=>handleRecorderIntake(new Request(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Recording-Id":"12345678-1234-8234-8234-123456789abc","X-Recording-Filename":"test.json"},body:value}),url,env,"z");
 assert.equal((await send()).status,503);
 assert.equal(sql.prepare("SELECT archived_at FROM scrim_recording_receipts").get().archived_at,null);
 fail=false;
 const first=await send();assert.equal(first.status,200);
 const ack=await first.json();assert.equal(ack.archived,true);assert.equal(ack.source,"recorder");assert.equal(sql.prepare("SELECT submitting_username FROM scrim_recording_receipts").get().submitting_username,"a");assert.equal(ack.byteLength,new TextEncoder().encode(body).byteLength);
 assert.equal(ack.sha256,Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body))).toString("hex"));
 assert.deepEqual(await (await send()).json(),ack);
 assert.equal(puts,1);assert.equal(objects.size,1);
 const stored=objects.values().next().value;
 assert.equal(new TextDecoder().decode(stored.bytes),body);
 const archivedEvents=JSON.parse(new TextDecoder().decode(stored.bytes)).events;
 assert.deepEqual(archivedEvents,events);
 const finishes=archivedEvents.filter(e=>e.kind==="finish_observation");
 assert.deepEqual(finishes.map(e=>[e.data.accountId,e.data.finishTimeMs]),[["account-a",28457],["account-b",30122]]);
 assert.ok(finishes[0].sequence<archivedEvents.find(e=>e.kind==="player_not_observed").sequence);
 assert.ok(archivedEvents.find(e=>e.kind==="round_interrupted").sequence>finishes[1].sequence);
 assert.deepEqual(archivedEvents.filter(e=>e.kind==="checkpoint_observation").map(e=>e.data.speedKph),[288,null]);
 assert.equal(finishes[1].data.source,"mlfeed_explicit_finish");
 assert.equal(archivedEvents.find(e=>e.kind==="finish_order_observation").data.competitionModeValidated,false);
 assert.equal((await send("changed")).status,409);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM scrim_recording_receipts").get().n,1);
 await revokeOwnedRecorderDevice(env,"z","12345",p.deviceId);
 assert.equal((await send()).status,401);
});
test("recording body is bounded even without content-length",async()=>{
 const make=body=>new Request("https://fixture.invalid",{method:"POST",body});
 await assert.rejects(readRecordingBytes(make("")),/attachment_empty/);
 await assert.rejects(readRecordingBytes(make(new Uint8Array(MAX_REPLAY_BYTES+1))),/attachment_too_large/);
 assert.equal((await readRecordingBytes(make("é"))).byteLength,2);
});


test("instance validation is device-bound, versioned, and distinct from admission",async()=>{
 const {env}=fixture(),p=await pair(env);
 const url=new URL("https://fixture.invalid/v1/recorder/instance");
 const call=(version="0.0.13",account=null,bearer=p.capability,id="a".repeat(64))=>{
  const headers={Authorization:"Bearer "+bearer,"X-Zenith-Recorder-Version":version,"X-Zenith-Recorder-Instance":id};
  if(account)headers["X-Zenith-Observed-Account"]=account;
  return handleRecorderInstance(new Request(url,{headers}),url,env,"z");
 };
 const v=await (await call()).json();
 assert.equal(v.deviceAuthorized,true);assert.equal(v.compatible,true);assert.equal(v.accountMatch,"unknown");assert.equal(v.autoCaptureAllowed,false);assert.equal(v.joinAuthorized,false);
 const mismatch=await (await call("0.0.13","account-b")).json();assert.equal(mismatch.accountMatch,"mismatch");assert.equal(mismatch.context,null);
 const match=await (await call("0.0.13","account-a")).json();assert.equal(match.accountMatch,"matches");assert.equal(match.autoCaptureAllowed,false);
 const future=await (await call("0.0.14","account-a")).json();
 assert.equal(future.compatible,true);assert.equal(future.version,"0.0.14");assert.equal(future.accountMatch,"matches");assert.equal(future.autoCaptureAllowed,false);
 assert.equal((await (await call("0.0.12")).json()).compatible,false);
 assert.equal((await (await call("0.0.15")).json()).compatible,false);
 assert.equal((await call("0.0.13",null,p.capability,"bad")).status,400);
 assert.equal((await call("0.0.13",null,"invalid")).status,401);
 assert.equal((await call("0.0.14",null,"invalid")).status,401);
 await revokeOwnedRecorderDevice(env,"z","12345",p.deviceId);
 assert.equal((await call()).status,401);
});

test("Discord self-check is recent, owner-bound and revocation-aware",async()=>{
 const {sql,env}=fixture(),p=await pair(env),db=env.OPS_CONTROL_DB;
 const url=new URL("https://fixture.invalid/v1/recorder/instance");
 const send=(version,account,token=p.capability)=>handleRecorderInstance(new Request(url,{headers:{
  Authorization:"Bearer "+token,"X-Zenith-Recorder-Version":version,"X-Zenith-Recorder-Instance":"b".repeat(64),
  ...(account?{"X-Zenith-Observed-Account":account}:{})
 }}),url,env,"z");
 const state=()=>readDiscordRecorderValidation(db,"z","12345");
 assert.equal((await state()).state,"not_seen");
 assert.equal((await readDiscordRecorderValidation(db,"z","23456")).state,"no_device");
 assert.equal((await readDiscordRecorderValidation(db,"other","12345")).state,"not_registered");
 assert.equal((await send("0.0.13",null)).status,200);
 assert.equal((await state()).state,"account_unknown");
 assert.equal((await send("0.0.13","account-b")).status,200);
 assert.equal((await state()).state,"account_mismatch");
 assert.equal((await send("0.0.12","account-a")).status,200);
 assert.equal((await state()).state,"incompatible");
 assert.equal((await send("0.0.13","account-a")).status,200);
 assert.equal((await state()).state,"validated");
 assert.doesNotMatch(formatDiscordRecorderValidation(await state()),/account-a|12345|deviceId|credential/);
 const seen=sql.prepare("SELECT instance_checked_at AS n FROM recorder_devices").get().n;
 assert.equal((await readDiscordRecorderValidation(db,"z","12345",seen+31)).state,"stale");
 assert.equal((await readDiscordRecorderValidation(db,"z","12345",seen-1)).state,"stale");
 assert.equal((await send("0.0.13","account-a","invalid")).status,401);
 assert.equal((await state()).state,"validated");
 await revokeOwnedRecorderDevice(env,"z","12345",p.deviceId);
 assert.equal((await state()).state,"no_device");
 assert.equal((await send("0.0.13","account-a")).status,401);
 sql.prepare("UPDATE recorder_devices SET revoked_at=NULL").run();
 sql.prepare("UPDATE player_records SET membership_status='inactive' WHERE league_id='z' AND tmid_number=1").run();
 assert.equal((await state()).state,"not_active");
 assert.equal((await send("0.0.13","account-a")).status,403);
 sql.prepare("UPDATE player_records SET membership_status='active',tm_account_id='changed' WHERE league_id='z' AND tmid_number=1").run();
 assert.equal((await state()).state,"no_device");
});

test("scoped sandbox panel registers active test identity without Discord effects, pairs and validates",async()=>{
 const {handleSandboxPanel}=await import("../backend/api/src/testing/panel-http.js");
 const {sql,env}=fixture();
 sql.exec("ALTER TABLE player_records ADD COLUMN created_by_discord_user_id TEXT; CREATE TABLE player_tmid_sequences(league_id TEXT PRIMARY KEY,next_tmid_number INTEGER); INSERT INTO player_tmid_sequences VALUES('z',3)");
 const actor="100000000000000077",account="77777777-7777-4777-8777-777777777777",secret="a".repeat(64);
 env.ZENITH_COMPETITION_ENVIRONMENT="testing";env.RECORDINGS_BUCKET={};
 const raw={ZENITH_COMPETITION_ENVIRONMENT:"testing",TEST_CONTROL_DB:env.OPS_CONTROL_DB,TEST_RECORDINGS_BUCKET:env.RECORDINGS_BUCKET,TEST_PANEL_ENABLED:"true",TEST_PANEL_SERVICE_SECRET:secret,TEST_RECORDER_OPERATOR_TOKEN:"operator",TEST_RECORDER_SIGNING_SECRET:env.TM_OPS_SESSION_SIGNING_SECRET};
 const url=new URL("https://fixture.invalid/v1/sandbox/panel");
 let fetches=0;
 const fetcher=async(u,init)=>{fetches++;assert.equal(u,"https://trackmania.io/api/player/"+account);assert.equal(init.redirect,"manual");return Response.json({accountid:account,displayname:"TestDriver"});};
 const call=(b,token=secret,config=raw,scope=env)=>handleSandboxPanel(new Request(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({actor,issuedAt:Math.floor(Date.now()/1000),...b})}),url,config,scope,"z",fetcher);
 const register={action:"register",name:"Test player",tmio:"https://trackmania.io/#/player/"+account};
 assert.equal((await call(register,"b".repeat(64))).status,401);
 assert.equal((await call(register,secret,{...raw,OPS_CONTROL_DB:env.OPS_CONTROL_DB})).status,503);
 assert.equal((await call({...register,discordId:"23456"})).status,400);
 assert.equal((await call({...register,issuedAt:1})).status,400);
 assert.equal(fetches,0);
 const r=await call(register);assert.equal(r.status,201);assert.deepEqual(await r.json(),{environment:"testing",status:"registered",tmid:"TM3",tmName:"TestDriver"});
 assert.equal(sql.prepare("SELECT membership_status FROM player_records WHERE tmid_number=3").get().membership_status,"active");
 assert.equal((await call(register)).status,200);assert.equal(fetches,2);
 assert.deepEqual(await (await call({action:"validate"})).json(),{environment:"testing",state:"no_device"});
 const challenge=await (await createRecorderPairing(env,"z")).json();
 assert.equal((await call({action:"pair",code:challenge.userCode,actor:"100000000000000078"})).status,403);
 const displayed=challenge.userCode.match(/.{4}/g).join("-");
 assert.equal((await call({action:"pair",code:displayed+"-"})).status,400);
 assert.deepEqual(await (await call({action:"pair",code:displayed})).json(),{environment:"testing",status:"approved"});
 const redeemed=await redeemRecorderPairing(req(challenge.secret),env,"z",challenge.pairingId);assert.equal(redeemed.status,200);
 assert.deepEqual(await (await call({action:"validate"})).json(),{environment:"testing",state:"not_seen"});
 assert.equal((await call({action:"pair",code:challenge.userCode})).status,409);
});

 test("testing fetch rejects redirects without forwarding credentials",async()=>{
 const {fetchWithoutRedirect}=await import("../backend/api/src/testing/no-redirect-fetch.js");
 for(const status of [301,302,303,307,308]){
  let calls=0;
  await assert.rejects(fetchWithoutRedirect(async(url,init)=>{calls++;assert.equal(url,"https://fixture.invalid");assert.equal(init.redirect,"manual");return new Response(null,{status,headers:{Location:"https://other.invalid"}});},"https://fixture.invalid",{headers:{Authorization:"Bearer fixture"}}),/upstream_redirect_rejected/);
  assert.equal(calls,1);
 }
 });

test("pairing code normalization accepts only canonical or displayed hexadecimal format",async()=>{
 const {normalizeRecorderPairingCode}=await import("../backend/api/src/recorder-pairing.js");
 for(const code of ["0123456789ABCDEF","0123-4567-89ab-cdef"])assert.equal(normalizeRecorderPairingCode(code),"0123456789ABCDEF");
 for(const code of [null,123,"0123--4567-89AB-CDEF","0123 4567 89AB CDEF","0123-4567-89AB-CDEG","0123456789ABCDE","0123456789ABCDEF\n"])assert.equal(normalizeRecorderPairingCode(code),null);
});

// Ordinary Discord transport reuses the same challenge/credential service.
test("ordinary recorder pair is private, self scoped and redeems the canonical identity",async()=>{
 const {sql,env}=fixture(),actor="100000000000000001",other="100000000000000002";
 sql.prepare("UPDATE player_records SET discord_user_id=? WHERE tmid_number=1").run(actor);
 sql.prepare("UPDATE player_records SET discord_user_id=? WHERE tmid_number=2").run(other);
 env.ZENITH_COMPETITION_ENVIRONMENT="production";
 const challenge=await (await createRecorderPairing(env,"z")).json();
 const interaction={type:2,application_id:DISCORD_APPLICATION_ID,guild_id:LEAGUE_GUILD_ID,member:{user:{id:actor}},data:{name:"recorder",options:[{type:1,name:"pair",options:[{type:3,name:"code",value:challenge.userCode.match(/.{4}/g).join("-")}]}]}};
 const run=async(i=interaction,e=env)=>{
  const body=await (await handleRecorderCommand(i,e,"z")).json();
  assert.equal(body.data.flags,64);assert.deepEqual(body.data.allowed_mentions,{parse:[]});
  assert.ok(!JSON.stringify(body).includes(challenge.userCode)&&!JSON.stringify(body).includes(challenge.secret));
  return body.data.content;
 };
 const unapproved=()=>assert.equal(sql.prepare("SELECT approved_at FROM recorder_pairings").get().approved_at,null);
 assert.match(await run({...interaction,guild_id:other}),/configured Zenith server/);unapproved();
 assert.match(await run({...interaction,member:{user:{id:"100000000000000099"}}}),/registration/);unapproved();
 sql.prepare("UPDATE player_records SET membership_status='inactive' WHERE tmid_number=1").run();
 assert.match(await run(),/registration/);unapproved();
 sql.prepare("UPDATE player_records SET membership_status='active' WHERE tmid_number=1").run();
 assert.match(await run(interaction,{...env,ZENITH_COMPETITION_ENVIRONMENT:"testing"}),/unavailable/);unapproved();
 assert.match(await run({...interaction,data:{name:"recorder",options:[{type:1,name:"pair",options:[...interaction.data.options[0].options,{type:6,name:"user",value:other}]}]}}),/Enter the pairing code/);unapproved();
 assert.match(await run(),/approved/);
 assert.equal(sql.prepare("SELECT approved_discord_id FROM recorder_pairings").get().approved_discord_id,actor);
 assert.match(await run({...interaction,member:{user:{id:other}}}),/expired, already used or unavailable/);
 const redeemed=await redeemRecorderPairing(req(challenge.secret),env,"z",challenge.pairingId);
 assert.equal(redeemed.status,200);const device=await redeemed.json();
 assert.equal(device.session.actor.tmid,"TM1");assert.equal(device.session.actor.discordUserId,actor);
 const validate={...interaction,data:{name:"recorder",options:[{type:1,name:"validate"}]}};
 assert.match(await run(validate),/has not reported/);
 const expired=await (await createRecorderPairing(env,"z")).json();
 sql.prepare("UPDATE recorder_pairings SET expires_at=1 WHERE pairing_id=?").run(expired.pairingId);
 assert.match(await run({...interaction,data:{name:"recorder",options:[{type:1,name:"pair",options:[{type:3,name:"code",value:expired.userCode}]}]}}),/expired, already used or unavailable/);
});
