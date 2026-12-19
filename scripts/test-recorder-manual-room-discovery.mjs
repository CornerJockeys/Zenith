import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {discoverPlayerSessions} from "../backend/api/src/session-discovery.js";
import {resolveRecorderRoom} from "../backend/api/src/recorder-instance-http.js";

const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE verification_config_generations(league_id TEXT PRIMARY KEY,generation INTEGER);
 CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,tm_account_id TEXT,membership_status TEXT,PRIMARY KEY(league_id,tmid_number));
 INSERT INTO player_records VALUES('z',1,'12345','account-a','active'),('z',2,'23456','account-b','active'),('z',3,'34567','account-c','active');
 CREATE TABLE seasons(league_id TEXT,season_id TEXT,status TEXT);
 INSERT INTO seasons VALUES('z','sandbox-weekend','active');
 CREATE TABLE franchises(league_id TEXT,franchise_key TEXT,display_name TEXT);
 CREATE TABLE season_roster_memberships(league_id TEXT,season_id TEXT,tmid_number INTEGER,franchise_key TEXT,status TEXT,joined_at INTEGER,left_at INTEGER);
 CREATE TABLE franchise_staff_assignments(league_id TEXT,tmid_number INTEGER,franchise_key TEXT,position TEXT,status TEXT,starts_at INTEGER,ends_at INTEGER,captain_season_id TEXT,captain_division TEXT);
 CREATE TABLE matches(league_id TEXT,match_id TEXT,season_id TEXT,status TEXT,scheduled_start_at INTEGER,schedule_version INTEGER,round_key TEXT,division TEXT,home_team_key TEXT,away_team_key TEXT);
 CREATE TABLE match_outcome_events(league_id TEXT,match_id TEXT);
 CREATE TABLE scrim_intake_sessions(league_id TEXT,scrim_id TEXT,season_id TEXT,queue_key TEXT,policy TEXT,status TEXT,created_at INTEGER,closed_at INTEGER);
 CREATE TABLE scrim_intake_participants(league_id TEXT,scrim_id TEXT,tmid_number INTEGER);
 CREATE TABLE scrim_frozen_plans(league_id TEXT,scrim_id TEXT,plan_json TEXT,plan_sha256 TEXT,frozen_at INTEGER);
 CREATE TABLE scrim_plan_activations(league_id TEXT,scrim_id TEXT,plan_sha256 TEXT,started_at INTEGER,confirmed_at INTEGER);
 CREATE TABLE recorder_room_whitelist(league_id TEXT,server_login TEXT,room_name TEXT,enabled INTEGER);
 CREATE TABLE scrim_manual_room_contexts(league_id TEXT,scrim_id TEXT,scope_token TEXT,room_name TEXT,server_login TEXT,recorded_at INTEGER);
 CREATE TABLE session_room_assignment_revisions(league_id TEXT,session_kind TEXT,session_id TEXT,season_id TEXT,revision INTEGER,scope_token TEXT,state TEXT,room_name TEXT,server_login TEXT,provider TEXT,activity_id TEXT,internal_room_id TEXT);
 CREATE VIEW current_session_room_assignments AS SELECT * FROM session_room_assignment_revisions;`);
 const db={prepare(query){return {bind(...args){return {
   async first(){return sql.prepare(query).get(...args)??null;},
   async all(){return {results:sql.prepare(query).all(...args)};},
   async run(){return {meta:sql.prepare(query).run(...args)};}
 };}};}};
 return {sql,db};
}
async function configured(){
 const {sql,db}=fixture(),now=Math.floor(Date.now()/1000),created=now-60;
 const plan={schema:"zenith.scrim-plan.v1",leagueId:"z",scrimId:"scrim-one",seasonId:"sandbox-weekend",
  queueKey:"scrim-queue",policy:"development",frozenAt:created,sidePolicyVersion:"slot-order-v1",
  participants:[
   {tmidNumber:1,discordUserId:"12345",accountId:"account-a",name:"A",side:"A"},
   {tmidNumber:2,discordUserId:"23456",accountId:"account-b",name:"B",side:"B"}
  ],maps:[{order:1,key:"fixture-map",uid:"map-one"}],scoringPolicy:null};
 const json=JSON.stringify(plan),scope=await hash(json);
 sql.prepare("INSERT INTO scrim_intake_sessions VALUES('z','scrim-one','sandbox-weekend','scrim-queue','development','collecting',?,NULL)").run(created);
 sql.exec("INSERT INTO scrim_intake_participants VALUES('z','scrim-one',1),('z','scrim-one',2)");
 sql.prepare("INSERT INTO scrim_frozen_plans VALUES('z','scrim-one',?,?,?)").run(json,scope,created);
 sql.prepare("INSERT INTO scrim_plan_activations VALUES('z','scrim-one',?,?,?)").run(scope,created,created);
 sql.prepare("INSERT INTO scrim_manual_room_contexts VALUES('z','scrim-one',?,'Room One','room-one',?)").run(scope,created);
 sql.exec("INSERT INTO recorder_room_whitelist VALUES('z','room-one','Room One',1)");
 const actor={leagueId:"z",tmidNumber:1,discordUserId:"12345",environment:"testing"};
 return {sql,db,actor,scope,now};
}
test("active manual room resolves only to linked scrim participant and frozen activated scope",async()=>{
 const {sql,db,actor,scope}=await configured();
 const list=await discoverPlayerSessions(db,actor,{roomLogin:"room-one"});
 assert.equal(list.sessions.length,1);assert.equal(list.hasMore,false);
 const context=await resolveRecorderRoom(db,actor,"room-one");
 assert.equal(context.sessionId,"scrim-one");
 assert.equal(context.scopeToken,scope);
 assert.equal(context.activationState,"activation_confirmed");
 assert.equal(context.expectedRoom.provider,"manual");
 assert.equal(context.expectedRoom.serverLogin,"room-one");
 assert.equal(context.expectedRoom.assignmentRevision,1);
 assert.equal(context.joinAuthorized,false);
 assert.equal(context.automaticBindingAllowed,false);
 assert.equal(await resolveRecorderRoom(db,actor,"other-room"),null);
 assert.equal(await resolveRecorderRoom(db,{...actor,tmidNumber:3,discordUserId:"34567"},"room-one"),null);
 sql.exec("UPDATE recorder_room_whitelist SET enabled=0 WHERE server_login='room-one'");
 assert.equal(await resolveRecorderRoom(db,actor,"room-one"),null);
 sql.exec("UPDATE recorder_room_whitelist SET enabled=1 WHERE server_login='room-one'");
 sql.exec("UPDATE scrim_intake_sessions SET status='closed' WHERE scrim_id='scrim-one'");
 assert.equal(await resolveRecorderRoom(db,actor,"room-one"),null);
});
test("a manual room with a stale scope or ambiguous provider identity is not automatically selected",async()=>{
 const {sql,db,actor}=await configured();
 sql.exec("UPDATE scrim_manual_room_contexts SET scope_token='outdated' WHERE scrim_id='scrim-one'");
 assert.equal(await resolveRecorderRoom(db,actor,"room-one"),null);
 sql.exec("UPDATE scrim_manual_room_contexts SET scope_token=(SELECT plan_sha256 FROM scrim_frozen_plans) WHERE scrim_id='scrim-one'");
 sql.prepare("INSERT INTO matches VALUES('z','other-match','sandbox-weekend','scheduled',?,1,'round-one','ML','home','away')").run(Math.floor(Date.now()/1000));
 sql.exec("INSERT INTO session_room_assignment_revisions VALUES('z','match','other-match','sandbox-weekend',1,'1','reported_ready','Other Room','room-one','nadeo-club',NULL,NULL)");
 assert.equal(await resolveRecorderRoom(db,actor,"room-one"),null);
});

test("match room observers can capture within inclusive schedule window without gaining discovery access",async()=>{
 const {sql,db}=fixture(),now=1700000000;
 const actor={leagueId:"z",tmidNumber:3,discordUserId:"34567",environment:"testing"};
 sql.exec("INSERT INTO recorder_room_whitelist VALUES('z','match-room','Match Room',1); INSERT INTO franchises VALUES('z','home','Home'),('z','away','Away'); INSERT INTO session_room_assignment_revisions VALUES('z','match','match-one','sandbox-weekend',1,'1','reported_ready','Match Room','match-room','nadeo-club',NULL,NULL)");
 sql.prepare("INSERT INTO matches VALUES('z','match-one','sandbox-weekend','scheduled',?,1,'round-one','ML','home','away')").run(now);
 const resolve=(t=now)=>resolveRecorderRoom(db,actor,"match-room",{now:t});
 for(const t of [now-3600,now,now+3600]){
  const context=await resolve(t);assert.equal(context.sessionId,"match-one");assert.equal(context.joinAuthorized,false);assert.equal(context.automaticBindingAllowed,false);
 }
 assert.equal(await resolve(now-3601),null);assert.equal(await resolve(now+3601),null);
 assert.equal((await discoverPlayerSessions(db,actor,{now})).sessions.length,0);
 sql.exec("INSERT INTO session_room_assignment_revisions VALUES('z','match','old-match','sandbox-weekend',1,'1','reported_ready','Match Room','match-room','nadeo-club',NULL,NULL)");
 sql.prepare("INSERT INTO matches VALUES('z','old-match','sandbox-weekend','played',?,1,'round-one','ML','home','away')").run(now-86400);
 assert.equal((await resolve()).sessionId,"match-one");
 sql.exec("UPDATE matches SET status='scheduled',scheduled_start_at="+now+" WHERE match_id='old-match'");
 assert.equal(await resolve(),null);
 sql.exec("UPDATE matches SET status='played' WHERE match_id='old-match'");
 sql.exec("UPDATE recorder_room_whitelist SET enabled=0");assert.equal(await resolve(),null);
 sql.exec("UPDATE recorder_room_whitelist SET enabled=1; UPDATE matches SET schedule_version=2");assert.equal(await resolve(),null);
 sql.exec("UPDATE session_room_assignment_revisions SET scope_token='2'");assert.equal((await resolve()).scopeToken,"2");
 sql.exec("INSERT INTO match_outcome_events VALUES('z','match-one')");assert.equal(await resolve(),null);
 sql.exec("DELETE FROM match_outcome_events; UPDATE matches SET status='played'");assert.equal(await resolve(),null);
});

test("captain discovery is limited to the exact assigned tier and season",async()=>{
 const {sql,db}=fixture(),now=Math.floor(Date.now()/1000);
 const actor={leagueId:"z",tmidNumber:3,discordUserId:"34567",environment:"production"};
 sql.exec("INSERT INTO seasons VALUES('z','other-season','active'); INSERT INTO franchises VALUES('z','home','Home'),('z','away','Away')");
 for(const [id,season,division] of [["own","sandbox-weekend","ML"],["other-tier","sandbox-weekend","AL"],["other-season","other-season","ML"]])
   sql.prepare("INSERT INTO matches VALUES('z',?,?,'scheduled',?,1,'round-one',?,'home','away')").run(id,season,now,division);
 const assignment=sql.prepare("INSERT INTO franchise_staff_assignments VALUES('z',3,'home',?,'active',?,NULL,?,?)");
 assignment.run("captain",now-60,null,null);
 const ids=async()=> (await discoverPlayerSessions(db,actor,{now})).sessions.map(s=>s.sessionId).sort();
 assert.deepEqual(await ids(),[]);
 assignment.run("captain",now-60,"sandbox-weekend","ML");
 assert.deepEqual(await ids(),["own"]);
 assignment.run("gm",now-60,null,null);
 assert.deepEqual(await ids(),["other-season","other-tier","own"]);
 sql.close();
});
