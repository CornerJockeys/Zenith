import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { archiveRawMatchReceipt, recoverRawMatchReceipt, rawReplayKey, MAX_REPLAY_BYTES } from "../backend/api/src/replay-r2-archive.js";

function fixture(){
  const sqlite=new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON; CREATE TABLE matches (league_id TEXT,match_id TEXT,season_id TEXT,PRIMARY KEY(league_id,match_id));");
  sqlite.exec(readFileSync(new URL("../backend/api/migrations/0006_match_replay_submissions.sql",import.meta.url),"utf8"));
  sqlite.exec("INSERT INTO matches VALUES ('Zenith','m1','s1');");
  const receipt=sqlite.prepare("INSERT INTO match_replay_submissions (submission_id,league_id,match_id,source,submitting_franchise_key,original_filename,created_at,updated_at) VALUES (?,'Zenith','m1','manual',?,'race.json',1,1)");
  receipt.run("home-1","home");
  receipt.run("away-1","away");
  // Validate the additive migration on a database that already contains receipts.
  sqlite.exec(readFileSync(new URL("../backend/api/migrations/0010_replay_r2_intake.sql",import.meta.url),"utf8"));
  sqlite.exec(readFileSync(new URL("../backend/api/migrations/0015_submission_provenance.sql",import.meta.url),"utf8"));
  let writes=0,puts=0;
  const db={prepare(sql){return {bind(...args){return {
    async first(){return sqlite.prepare(sql).get(...args)??null;},
    async run(){writes++;return {meta:sqlite.prepare(sql).run(...args)};}
  };}};}};
  const objects=new Map();
  const bucket={async head(key){return objects.get(key)??null;},
    async get(key){const object=objects.get(key);return object?{...object,arrayBuffer:async()=>object.bytes.slice(0)}:null;},
    async put(key,bytes,opts){
      puts++;
      assert.equal(opts.onlyIf.get("If-None-Match"),"*");
      if(objects.has(key))return null;
      const object={size:bytes.byteLength,customMetadata:opts.customMetadata,bytes:bytes.slice(0)};
      objects.set(key,object);return object;
    }};
  return {sqlite,db,bucket,objects,counts:()=>({writes,puts})};
}
const bytes=value=>new TextEncoder().encode(value).buffer;
const input=(submissionId,value="invalid JSON intentionally retained")=>({leagueId:"Zenith",matchId:"m1",submissionId,bytes:bytes(value)});

test("archive separates match and scrim seasons and escapes path separators",()=>{
  const base={leagueId:"Zenith",seasonId:"s1",sessionId:"a/b",receiptId:"r1"};
  assert.equal(rawReplayKey({...base,sessionType:"MATCH"}),"leagues/Zenith/seasons/s1/matches/a%2Fb/raw/r1.json");
  assert.equal(rawReplayKey({...base,sessionType:"SCRIM"}),"leagues/Zenith/seasons/s1/scrims/a%2Fb/raw/r1.json");
  assert.throws(()=>rawReplayKey({...base,sessionType:"other"}),/invalid_session_type/);
});
test("identical evidence retains two independent receipts and objects",async()=>{
  const f=fixture();
  const a=await archiveRawMatchReceipt(f.db,f.bucket,input("home-1"));
  const b=await archiveRawMatchReceipt(f.db,f.bucket,input("away-1"));
  assert.equal(a.sha256,b.sha256);
  assert.notEqual(a.key,b.key);
  assert.equal(f.objects.size,2);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM match_replay_submissions WHERE content_sha256=?").get(a.sha256).n,2);
  assert.equal(new TextDecoder().decode(f.objects.get(a.key).bytes),"invalid JSON intentionally retained");
});
test("retry does not rewrite an unchanged receipt or object",async()=>{
  const f=fixture();
  const a=await archiveRawMatchReceipt(f.db,f.bucket,input("home-1"));
  assert.deepEqual(await archiveRawMatchReceipt(f.db,f.bucket,input("home-1")),a);
  assert.deepEqual(f.counts(),{writes:1,puts:1});
  await assert.rejects(archiveRawMatchReceipt(f.db,f.bucket,input("home-1","different")),/receipt_evidence_conflict/);
  assert.deepEqual(f.counts(),{writes:1,puts:1});
});
test("missing receipt and oversized evidence cannot reach R2",async()=>{
  const f=fixture();
  await assert.rejects(archiveRawMatchReceipt(f.db,f.bucket,input("missing")),/submission_receipt_not_found/);
  await assert.rejects(archiveRawMatchReceipt(f.db,f.bucket,{...input("home-1"),bytes:new ArrayBuffer(MAX_REPLAY_BYTES+1)}),/invalid_replay_size/);
  assert.deepEqual(f.counts(),{writes:0,puts:0});
});
test("R2 failure leaves receipt without an evidence pointer",async()=>{
  const f=fixture();
  f.bucket.put=async()=>{throw Error("bucket unavailable");};
  await assert.rejects(archiveRawMatchReceipt(f.db,f.bucket,input("home-1")),/bucket unavailable/);
  assert.equal(f.sqlite.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id='home-1'").get().raw_object_key,null);
  assert.equal(f.counts().writes,0);
});

test("recovers an interrupted D1 pointer write without another R2 PUT",async()=>{
  const f=fixture();
  const a=await archiveRawMatchReceipt(f.db,f.bucket,input("home-1"));
  f.sqlite.exec("UPDATE match_replay_submissions SET raw_object_key=NULL,raw_byte_length=NULL,content_sha256=NULL WHERE submission_id='home-1'");
  const recovered=await recoverRawMatchReceipt(f.db,f.bucket,input("home-1"));
  assert.equal(recovered.key,a.key);
  assert.equal(recovered.sha256,a.sha256);
  assert.equal(f.counts().puts,1);
  assert.equal(f.sqlite.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id='home-1'").get().raw_object_key,a.key);
});
test("recovery never acknowledges an absent or corrupt object",async()=>{
  const f=fixture();
  assert.equal(await recoverRawMatchReceipt(f.db,f.bucket,input("home-1")),null);
  const a=await archiveRawMatchReceipt(f.db,f.bucket,input("home-1"));
  f.objects.get(a.key).bytes=bytes("corrupted");
  await assert.rejects(recoverRawMatchReceipt(f.db,f.bucket,input("home-1")),/archive_evidence_conflict/);
  f.objects.delete(a.key);
  await assert.rejects(recoverRawMatchReceipt(f.db,f.bucket,input("home-1")),/archived_object_missing/);
});

test("archive acknowledgment verifies stored bytes and preserves first archive timestamp",async()=>{
 const f=fixture();
 const a=await archiveRawMatchReceipt(f.db,f.bucket,input("home-1"));
 const read=()=>f.sqlite.prepare("SELECT raw_archived_at FROM match_replay_submissions WHERE submission_id='home-1'").get().raw_archived_at;
 const time=read();assert.ok(Number.isSafeInteger(time)&&time>0);
 await archiveRawMatchReceipt(f.db,f.bucket,input("home-1"));assert.equal(read(),time);
 f.objects.get(a.key).bytes=bytes("corrupted");
 await assert.rejects(archiveRawMatchReceipt(f.db,f.bucket,input("home-1")),/archive_evidence_conflict/);
});
