import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { submissionTiming,refreshSubmissionTiming,recordStaffMatchCompletion } from "../backend/api/src/submission-timing.js";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE matches(league_id TEXT,match_id TEXT,status TEXT,schedule_version INTEGER,scheduled_start_at INTEGER,PRIMARY KEY(league_id,match_id)); CREATE TABLE league_admins(league_id TEXT,tmid_number INTEGER,status TEXT); CREATE TABLE league_settings(league_id TEXT,setting_key TEXT,setting_json TEXT); CREATE TABLE match_outcome_events(league_id TEXT,match_id TEXT); CREATE TABLE match_ncp_cases(league_id TEXT,match_id TEXT,schedule_version INTEGER,status TEXT); INSERT INTO matches VALUES('z','m','played',1,900); INSERT INTO league_admins VALUES('z',1,'active');");
 for(const name of ["0006_match_replay_submissions.sql","0015_submission_provenance.sql","0017_completion_history.sql","0035_schedule_scoped_completion.sql"])
  sql.exec(readFileSync(new URL("../backend/api/migrations/"+name,import.meta.url),"utf8"));
 const insert=sql.prepare("INSERT INTO match_replay_submissions(submission_id,league_id,match_id,source,submitting_franchise_key,original_filename,created_at,updated_at,receipt_schedule_version) VALUES(?,'z','m','manual','home','r.json',?,?,1)");
 for(const n of [1299,1300,1301])insert.run(String(n),n,n);
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)??null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return {meta:sql.prepare(query).run(...args)};}};}};},
 async batch(statements){sql.exec("BEGIN");try{const results=[];for(const s of statements)results.push(await s.run());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 return {sql,db};
}
test("five-minute boundary and unknown completion",()=>{
 assert.equal(submissionTiming(1299,1000).status,"within_window");
 assert.equal(submissionTiming(1300,1000).status,"within_window");
 assert.equal(submissionTiming(1301,1000).status,"late");
 assert.deepEqual(submissionTiming(1301,null),{deadline:null,status:"undetermined"});
});
test("staff completion and correction update flags without changing receipt times",async()=>{
 const {sql,db}=fixture();
 const base={leagueId:"z",matchId:"m",actorTmidNumber:1,completedAt:1000,expectedRevision:0,expectedScheduleVersion:1,reason:"Confirmed finish",now:2000};
 assert.equal((await refreshSubmissionTiming(db,base)).deadline,null);
 await assert.rejects(recordStaffMatchCompletion(db,{...base,actorTmidNumber:2}),/league_admin_required/);
 await recordStaffMatchCompletion(db,base);
 const rows=()=>sql.prepare("SELECT created_at,timing_status FROM match_replay_submissions ORDER BY created_at").all().map(r=>[r.created_at,r.timing_status]);
 assert.deepEqual(rows(),[[1299,"within_window"],[1300,"within_window"],[1301,"late"]]);
 await assert.rejects(recordStaffMatchCompletion(db,base),/completion_revision_conflict/);
 await recordStaffMatchCompletion(db,{...base,expectedRevision:1,completedAt:1001,reason:"Corrected finish"});
 assert.deepEqual(rows(),[[1299,"within_window"],[1300,"within_window"],[1301,"within_window"]]);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM match_completion_history").get().n,2);
 assert.equal((await refreshSubmissionTiming(db,base)).updated,0);
});

test("configured window is frozen for completion corrections",async()=>{
 const {sql,db}=fixture();
 sql.prepare("INSERT INTO league_settings VALUES('z','match.submission_window_seconds','600')").run();
 const base={leagueId:"z",matchId:"m",actorTmidNumber:1,completedAt:1000,expectedRevision:0,expectedScheduleVersion:1,reason:"Confirmed finish",now:2000};
 assert.equal((await recordStaffMatchCompletion(db,base)).deadline,1600);
 sql.prepare("UPDATE league_settings SET setting_json='120'").run();
 assert.equal((await recordStaffMatchCompletion(db,{...base,expectedRevision:1,completedAt:1010})).deadline,1610);
 sql.close();
});

test("reschedule invalidates timing without rewriting old completion or receipt history",async()=>{
 const {sql,db}=fixture();
 const base={leagueId:"z",matchId:"m",actorTmidNumber:1,completedAt:1000,expectedRevision:0,expectedScheduleVersion:1,reason:"Confirmed finish",now:3000};
 await recordStaffMatchCompletion(db,base);
 sql.prepare("UPDATE matches SET schedule_version=2,scheduled_start_at=2000").run();
 assert.equal((await refreshSubmissionTiming(db,base)).deadline,null);
 assert.ok(sql.prepare("SELECT timing_status FROM match_replay_submissions").all().every(r=>r.timing_status==="undetermined"));
 await assert.rejects(recordStaffMatchCompletion(db,{...base,expectedRevision:1}),/completion_schedule_conflict/);
 await recordStaffMatchCompletion(db,{...base,expectedRevision:1,expectedScheduleVersion:2,completedAt:2100});
 assert.equal((await refreshSubmissionTiming(db,base)).deadline,2400);
 assert.ok(sql.prepare("SELECT timing_status FROM match_replay_submissions").all().every(r=>r.timing_status==="undetermined"));
 assert.deepEqual(sql.prepare("SELECT schedule_version FROM match_completion_history ORDER BY revision").all().map(r=>r.schedule_version),[1,2]);
 sql.close();
});
