import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {readPlayerScrimHistory} from "../backend/api/src/scrim-player-history.js";

const sql=new DatabaseSync(":memory:");
sql.exec(`
 CREATE TABLE seasons(league_id TEXT,season_id TEXT,PRIMARY KEY(league_id,season_id));
 CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,discord_user_id TEXT,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE current_scrim_review_successors(league_id TEXT,scrim_id TEXT,evidence_revision INTEGER);
 CREATE TABLE scrim_development_reviews(league_id TEXT,scrim_id TEXT,evidence_revision INTEGER);
 CREATE TABLE scrim_scoring_reviews(league_id TEXT,scrim_id TEXT,evidence_revision INTEGER);
 CREATE TABLE current_competition_correction_holds(league_id TEXT,target_kind TEXT,target_id TEXT);
 INSERT INTO seasons VALUES ('zenith','sandbox-weekend'),('zenith','season-1'),('other','sandbox-weekend');
 INSERT INTO player_records VALUES ('zenith',1,'11111'),('zenith',2,'22222'),('zenith',3,'33333'),('other',1,'11111');
`);
for(const name of ["0014_scrim_recording_intake","0094_scrim_participant_history_lookup"]){
 sql.exec(readFileSync(new URL(`../backend/api/migrations/${name}.sql`,import.meta.url),"utf8"));
}
sql.exec("ALTER TABLE scrim_intake_sessions ADD COLUMN evidence_revision INTEGER NOT NULL DEFAULT 0");
const db={prepare:text=>({bind:(...args)=>({all:()=>({results:sql.prepare(text).all(...args)})})})};
const a={leagueId:"zenith",tmidNumber:1,discordUserId:"11111",environment:"testing"};
const put=(id,time,{league="zenith",season="sandbox-weekend",phase="closed",people=[1]}={})=>{
 sql.prepare("INSERT INTO scrim_intake_sessions VALUES (?,?,?,'q','development',?,?,?,9)")
   .run(league,id,season,phase,time,phase==="closed"?time+30:null);
 for(const p of people)sql.prepare("INSERT INTO scrim_intake_participants VALUES (?,?,?)").run(league,id,p);
};
put("later",39,{people:[2]});
put("other-league",38,{league:"other"});
put("not-sandbox",37,{season:"season-1"});
put("scrim-e",35,{phase:"collecting",people:[1,2]});
put("scrim-d",30);
put("scrim-c",30);
put("scrim-b",30);
put("scrim-a",20,{phase:"cancelled"});
sql.prepare("INSERT INTO scrim_recording_receipts(receipt_id,league_id,scrim_id,tmid_number,upload_uuid,raw_object_key,raw_sha256,raw_byte_length,received_at) VALUES (?,'zenith','scrim-e',2,?,'private-key',?,5,40)")
 .run("private-racer-receipt","another-racers-upload","a".repeat(64));
sql.exec(`
 INSERT INTO scrim_development_reviews VALUES ('zenith','scrim-c',9),('zenith','scrim-d',9),('zenith','scrim-b',8);
 INSERT INTO current_scrim_review_successors VALUES ('zenith','scrim-b',9),('zenith','scrim-d',8);
 INSERT INTO current_competition_correction_holds VALUES ('zenith','scrim','scrim-c');
 INSERT INTO scrim_accepted_results VALUES ('zenith','scrim-b','private-result',printf('%064d',1),55,NULL);
`);

const first=await readPlayerScrimHistory(db,a,{now:100});
assert.deepEqual(first.sessions.map(s=>s.sessionId),["scrim-e","scrim-d","scrim-c"]);
assert.deepEqual(first.sessions.map(s=>s.reviewState),["not_reviewed","stale_evidence","under_review"]);
assert.equal(first.sessions[0].lifecycle,"collecting");
assert.equal(first.hasMore,true);
assert.ok(!/private|22222|receipt|score|bestTime/.test(JSON.stringify(first.sessions)));
put("new-after-first-page",101);
const second=await readPlayerScrimHistory(db,a,{now:110,cursor:first.nextCursor});
assert.deepEqual(second.sessions.map(s=>s.sessionId),["scrim-b","scrim-a"]);
assert.equal(second.sessions[0].reviewState,"review_recorded");
assert.equal(second.sessions[0].officialResultState,"unconfirmed_legacy_record");
assert.equal(second.sessions[1].lifecycle,"cancelled");
assert.equal(second.nextCursor,null);
const production=await readPlayerScrimHistory(db,{...a,environment:"production"},{now:100});
assert.equal(production.sessions[0].sessionId,"not-sandbox");
const empty=await readPlayerScrimHistory(db,{...a,tmidNumber:3,discordUserId:"33333"},{now:100});
assert.deepEqual(empty.sessions,[]);
await assert.rejects(readPlayerScrimHistory(db,{...a,discordUserId:"22222"},{now:100}),/identity_not_found/);
for(const [scope,now] of [[{...a,tmidNumber:2},110],[{...a,environment:"production"},110],[{...a,leagueId:"other"},110],[a,401]]) {
 await assert.rejects(readPlayerScrimHistory(db,scope,{now,cursor:first.nextCursor}),/invalid_or_expired/);
}
sql.exec("UPDATE player_records SET discord_user_id='99999' WHERE league_id='zenith' AND tmid_number=1");
await assert.rejects(readPlayerScrimHistory(db,a,{now:110,cursor:first.nextCursor}),/identity_not_found/);
console.log("Scrim history: identity, isolation, one row per session, keyset pagination and review-state fixture checks passed.");
