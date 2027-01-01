import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {allocateScrimRoom,handleScrimRoomPoolAdmin,readScrimRoomPool} from '../backend/api/src/scrim-room-pool.js';
const db=new DatabaseSync(':memory:');
db.exec(`
 CREATE TABLE scrim_intake_sessions(league_id TEXT,scrim_id TEXT,status TEXT,policy TEXT,evidence_revision INTEGER DEFAULT 0,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_frozen_plans(league_id TEXT,scrim_id TEXT,plan_sha256 TEXT,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_plan_activations(league_id TEXT,scrim_id TEXT,plan_sha256 TEXT);
 CREATE TABLE scrim_recording_receipts(league_id TEXT,scrim_id TEXT);
 CREATE TABLE session_room_assignment_revisions(league_id TEXT,session_kind TEXT,session_id TEXT,server_login TEXT,state TEXT);
 CREATE VIEW current_session_room_assignments AS SELECT * FROM session_room_assignment_revisions;
 CREATE TABLE verification_config_generations(league_id TEXT PRIMARY KEY,generation INTEGER);
 CREATE TABLE ops_audit_events(event_id TEXT,league_id TEXT,event_type TEXT,event_at INTEGER,actor_tmid_number INTEGER,source TEXT,request_json TEXT,result_json TEXT,created_at INTEGER);
 CREATE TRIGGER scrim_manual_room_context_guard BEFORE INSERT ON scrim_intake_sessions BEGIN SELECT 1; END;
`);
const migration=p=>readFileSync(new URL('../backend/api/migrations/'+p,import.meta.url),'utf8');
// Install the existing manual-room contract before the pool extension.
db.exec('DROP TRIGGER scrim_manual_room_context_guard');
db.exec(migration('0113_scrim_manual_room_context.sql'));
db.exec(migration('0200_scrim_room_pool.sql'));
const wrap=sql=>({bind(...args){return {
 async first(){return db.prepare(sql).get(...args)??null;},
 async all(){return {results:db.prepare(sql).all(...args)};},
 async run(){const r=db.prepare(sql).run(...args);return {meta:{changes:Number(r.changes)}};}
};}});
const d1={prepare:wrap,async batch(stmts){return Promise.all(stmts.map(s=>s.run()));}};
const seed=(id,policy='competitive',activated=true)=>{
 db.prepare('INSERT INTO scrim_intake_sessions(league_id,scrim_id,status,policy) VALUES(?,?,?,?)').run('Z',id,'collecting',policy);
 db.prepare('INSERT INTO scrim_frozen_plans VALUES(?,?,?)').run('Z',id,'hash-'+id);
 if(activated)db.prepare('INSERT INTO scrim_plan_activations VALUES(?,?,?)').run('Z',id,'hash-'+id);
};
const edit=async v=>handleScrimRoomPoolAdmin(new Request('https://example.test',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(v)}),d1,'Z',1);
assert.equal((await edit({serverLogin:'server1',roomName:'Scrim 1',enabled:true})).status,200);
assert.equal((await edit({serverLogin:'bad login',roomName:'Bad',enabled:true})).status,400);
seed('one');seed('two');seed('not-ready','development',false);
assert.equal((await allocateScrimRoom(d1,{leagueId:'Z',scrimId:'not-ready'},100)).state,'waiting');
const first=await allocateScrimRoom(d1,{leagueId:'Z',scrimId:'one'},100);
assert.equal(first.room.serverLogin,'server1');
assert.deepEqual(await allocateScrimRoom(d1,{leagueId:'Z',scrimId:'one'},101),first);
assert.equal((await allocateScrimRoom(d1,{leagueId:'Z',scrimId:'two'},102)).state,'waiting');
assert.equal((await readScrimRoomPool(d1,'Z'))[0].scrimId,'one');
assert.throws(()=>db.prepare('INSERT INTO session_room_assignment_revisions VALUES(?,?,?,?,?)').run('Z','match','m','server1','reported_ready'),/room_assignment_room_conflict/);
db.prepare("UPDATE scrim_intake_sessions SET status='closed' WHERE scrim_id='one'").run();
assert.equal((await allocateScrimRoom(d1,{leagueId:'Z',scrimId:'two'},103)).room.serverLogin,'server1');
assert.equal((await edit({serverLogin:'server1',roomName:'Scrim 1',enabled:false})).status,200);
seed('three');
assert.equal((await allocateScrimRoom(d1,{leagueId:'Z',scrimId:'three'},104)).state,'waiting');
assert.equal(db.prepare('SELECT count(*) n FROM scrim_manual_room_contexts').get().n,2);
assert.equal(db.prepare('SELECT count(*) n FROM ops_audit_events').get().n,2);
console.log('Scrim room pool regression passed');
