import {recorderAuthLimit,pruneRecorderAuthLimits} from "../backend/api/src/recorder-auth-limits.js";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {createRecorderPairing,approveRecorderPairing,redeemRecorderPairing,handleRecorderDevice,listRecorderDevices,revokeOwnedRecorderDevice} from "../backend/api/src/recorder-pairing.js";
import {authorizeCapabilityRequest,handleCapabilitySessionRequest} from "../backend/api/src/capability-sessions.js";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,discord_name TEXT,tm_name TEXT,tm_account_id TEXT,tmio_url TEXT,membership_status TEXT,created_at INTEGER,updated_at INTEGER,PRIMARY KEY(league_id,tmid_number)); INSERT INTO player_records VALUES('z',1,'12345','a','a','account-a','','active',1,1),('z',2,'23456','b','b','account-b','','active',1,1);");
 for(const name of ["0018_recorder_pairing.sql","0019_recorder_devices.sql","0020_recorder_auth_limits.sql"])sql.exec(readFileSync(new URL("../backend/api/migrations/"+name,import.meta.url),"utf8"));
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
