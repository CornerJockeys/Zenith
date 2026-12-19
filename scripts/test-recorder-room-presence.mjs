import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {
 readRecorderWhitelist,handleRecorderWhitelistAdmin,handleRecorderWhitelist,
 handleRecorderPresence,readRecorderRoomAvailability,pruneRecorderRoomPresence
} from "../backend/api/src/recorder-room-presence.js";
import {createRecorderPairing,approveRecorderPairing,redeemRecorderPairing,revokeOwnedRecorderDevice} from "../backend/api/src/recorder-pairing.js";

function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON");
 sql.exec(`CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,discord_name TEXT,tm_name TEXT,tm_account_id TEXT,tmio_url TEXT,membership_status TEXT,created_at INTEGER,updated_at INTEGER,PRIMARY KEY(league_id,tmid_number));
 INSERT INTO player_records VALUES('z',1,'12345','a','a','account-a','','active',1,1),('z',2,'23456','b','b','account-b','','active',1,1);
 CREATE TABLE league_maps(league_id TEXT,map_id TEXT,map_uid TEXT,name TEXT,status TEXT,PRIMARY KEY(league_id,map_id));
 INSERT INTO league_maps VALUES('z','m1','map-one','Map One','active'),('z','m2','map-two','Map Two','inactive');
 CREATE TABLE ops_audit_events(event_id TEXT PRIMARY KEY,league_id TEXT,event_type TEXT,event_at INTEGER,actor_tmid_number INTEGER,source TEXT,request_json TEXT,result_json TEXT,created_at INTEGER);
 CREATE TABLE scrim_intake_sessions(league_id TEXT,scrim_id TEXT,status TEXT,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_intake_participants(league_id TEXT,scrim_id TEXT,tmid_number INTEGER);
 CREATE TABLE scrim_manual_room_contexts(league_id TEXT,scrim_id TEXT,server_login TEXT);
 CREATE TABLE scrim_frozen_plans(league_id TEXT,scrim_id TEXT,plan_sha256 TEXT);
 CREATE TABLE scrim_plan_activations(league_id TEXT,scrim_id TEXT,plan_sha256 TEXT);
 CREATE TABLE matches(league_id TEXT,match_id TEXT,status TEXT,schedule_version INTEGER);
 CREATE TABLE match_outcome_events(league_id TEXT,match_id TEXT);
 CREATE TABLE session_room_assignment_revisions(league_id TEXT,session_kind TEXT,session_id TEXT,server_login TEXT,state TEXT,scope_token TEXT);
 CREATE VIEW current_session_room_assignments AS SELECT * FROM session_room_assignment_revisions;`);
 for(const name of ["0018_recorder_pairing.sql","0019_recorder_devices.sql","0020_recorder_auth_limits.sql","0114_recorder_room_presence.sql"]){
  sql.exec(readFileSync(new URL("../backend/api/migrations/"+name,import.meta.url),"utf8"));
 }
 const db={prepare(q){return {bind(...args){return {
  async first(){return sql.prepare(q).get(...args)??null;},
  async all(){return {results:sql.prepare(q).all(...args)};},
  async run(){return {meta:sql.prepare(q).run(...args)};}
 };}};},async batch(stmts){sql.exec("BEGIN");try{const results=[];for(const stmt of stmts)results.push(await stmt.run());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 const env={OPS_CONTROL_DB:db,TM_OPS_SESSION_SIGNING_SECRET:"test-signing-secret",TM_OPS_SESSION_ISSUER_TOKEN:"test-issuer-token"};
 return {sql,db,env};
}
async function paired(env){
 const challenge=await (await createRecorderPairing(env,"z")).json();
 assert.equal((await approveRecorderPairing(env,"z","12345",challenge.userCode)).status,200);
 const redeemed=await redeemRecorderPairing(new Request("https://fixture.invalid/",{method:"POST",headers:{Authorization:"Bearer "+challenge.secret}}),env,"z",challenge.pairingId);
 assert.equal(redeemed.status,200);
 return await redeemed.json();
}
const edit=(db,v)=>handleRecorderWhitelistAdmin(new Request("https://fixture.invalid/",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(v)}),db,"z",1);
const read=(env,token)=>{const url=new URL("https://fixture.invalid/v1/recorder/whitelist");return handleRecorderWhitelist(new Request(url,{headers:{Authorization:"Bearer "+token}}),url,env,"z");};
const report=(env,token,v)=>{const url=new URL("https://fixture.invalid/v1/recorder/presence");return handleRecorderPresence(new Request(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(v)}),url,env,"z");};
const payload=(roomLogin,rest={})=>({roomLogin,mapUid:"unexpected-map",observedAccount:"account-a",observedAccounts:["account-a","account-b"],recording:true,...rest});

test("central whitelist is deny by default, auditable and limited to active maps",async()=>{
 const {sql,db,env}=fixture(),p=await paired(env);
 assert.deepEqual((await readRecorderWhitelist(db,"z")).rooms,[]);
 assert.equal((await read(env,p.capability)).status,200);
 assert.equal((await edit(db,{kind:"map",mapId:"m2",enabled:true})).status,409);
 assert.equal((await edit(db,{kind:"room",serverLogin:"room-one",roomName:"Room One",enabled:true})).status,200);
 assert.equal((await edit(db,{kind:"map",mapId:"m1",enabled:true})).status,200);
 assert.deepEqual((await readRecorderWhitelist(db,"z")).rooms.map(row=>({...row})),[{serverLogin:"room-one",roomName:"Room One"}]);
 assert.deepEqual((await readRecorderWhitelist(db,"z")).maps.map(row=>({...row})),[{mapUid:"map-one",name:"Map One"}]);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM ops_audit_events").get().n,2);
 assert.equal((await edit(db,{kind:"room",serverLogin:"room-one",roomName:"Bad\nName",enabled:true})).status,400);
 assert.equal((await edit(db,{kind:"map",mapId:"m1",enabled:false})).status,200);
 assert.deepEqual((await readRecorderWhitelist(db,"z")).maps,[]);
});
test("linked device presence fences identity, retains unexpected maps, clears and expires",async()=>{
 const {sql,db,env}=fixture(),p=await paired(env),token=p.capability;
 assert.equal((await report(env,token,payload("room-one"))).status,403);
 await edit(db,{kind:"room",serverLogin:"room-one",roomName:"Room One",enabled:true});
 assert.equal((await report(env,"bad-token",payload("room-one"))).status,401);
 assert.equal((await report(env,token,payload("room-one",{observedAccount:"account-b"}))).status,403);
 assert.equal((await report(env,token,payload("room-one",{observedAccounts:["not valid"]}))).status,400);
 const ok=await report(env,token,payload("room-one"));assert.equal(ok.status,200);
 const seen=(await ok.json()).seenAt;
 assert.equal(sql.prepare("SELECT map_uid FROM recorder_room_presence").get().map_uid,"unexpected-map");
 let view=await readRecorderRoomAvailability(db,"z",{now:seen});
 assert.equal(view.rooms[0].occupancy,"observed_occupied");assert.equal(view.rooms[0].freshness,"fresh");
 assert.equal(view.rooms[0].activeRecorders,1);assert.equal(view.rooms[0].reportingPlayers,1);
 assert.doesNotMatch(JSON.stringify(view),/account-a|account-b|deviceId/);
 const staff=(await readRecorderRoomAvailability(db,"z",{staff:true,now:seen})).rooms[0];
 assert.deepEqual(staff.observedPlayerTmids,[1,2]);assert.equal(staff.observationComplete,false);
 view=await readRecorderRoomAvailability(db,"z",{now:seen+361});
 assert.equal(view.rooms[0].freshness,"stale");assert.equal(view.rooms[0].occupancy,"unknown");
 view=await readRecorderRoomAvailability(db,"z",{now:seen+601});
 assert.equal(view.rooms[0].freshness,"unknown");
 assert.equal(await pruneRecorderRoomPresence(db,"z",seen+601),1);
 assert.equal(await pruneRecorderRoomPresence(db,"z",seen+601),0);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM recorder_room_presence").get().n,0);
 assert.equal((await report(env,token,payload("room-one",{mapUid:null,observedAccounts:null,recording:false}))).status,200);
 assert.equal((await report(env,token,{roomLogin:null})).status,200);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM recorder_room_presence").get().n,0);
 assert.equal((await report(env,token,payload("room-one"))).status,200);
 await revokeOwnedRecorderDevice(env,"z","12345",p.deviceId);
 assert.equal((await report(env,token,payload("room-one"))).status,401);
 assert.equal((await readRecorderRoomAvailability(db,"z",{now:seen})).rooms[0].occupancy,"unknown");
});
test("reservation follows active manual room, confirmed provider scope and match outcome",async()=>{
 const {sql,db}=fixture();
 await edit(db,{kind:"room",serverLogin:"room-one",roomName:"Room One",enabled:true});
 await edit(db,{kind:"room",serverLogin:"room-two",roomName:"Room Two",enabled:true});
 sql.exec(`INSERT INTO scrim_intake_sessions VALUES('z','scrim1','collecting');
 INSERT INTO scrim_intake_participants VALUES('z','scrim1',1);
 INSERT INTO scrim_manual_room_contexts VALUES('z','scrim1','room-one');
 INSERT INTO matches VALUES('z','match1','scheduled',2);
 INSERT INTO session_room_assignment_revisions VALUES('z','match','match1','room-two','reported_ready','2');`);
 let view=await readRecorderRoomAvailability(db,"z");
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-one").reserved,true);
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-two").reserved,true);
 sql.exec("UPDATE scrim_intake_sessions SET status='closed' WHERE scrim_id='scrim1'; UPDATE matches SET schedule_version=3 WHERE match_id='match1';");
 view=await readRecorderRoomAvailability(db,"z");
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-one").reserved,false);
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-two").reserved,false);
 sql.exec("UPDATE matches SET schedule_version=2 WHERE match_id='match1'; INSERT INTO match_outcome_events VALUES('z','match1');");
 view=await readRecorderRoomAvailability(db,"z");
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-two").reserved,false);
 sql.exec(`INSERT INTO scrim_intake_sessions VALUES('z','scrim2','collecting');
 INSERT INTO scrim_frozen_plans VALUES('z','scrim2','hash-current');
 INSERT INTO scrim_plan_activations VALUES('z','scrim2','hash-current');
 INSERT INTO session_room_assignment_revisions VALUES('z','scrim','scrim2','room-two','reported_ready','hash-old');`);
 view=await readRecorderRoomAvailability(db,"z");
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-two").reserved,false);
 sql.exec("UPDATE session_room_assignment_revisions SET scope_token='hash-current' WHERE session_id='scrim2';");
 view=await readRecorderRoomAvailability(db,"z");
 assert.equal(view.rooms.find(r=>r.serverLogin==="room-two").reserved,true);
 const staff=(await readRecorderRoomAvailability(db,"z",{staff:true})).rooms.find(r=>r.serverLogin==="room-two");
 assert.deepEqual(staff.sessionIds,["scrim2"]);assert.deepEqual(staff.observedPlayerTmids,[]);
});
