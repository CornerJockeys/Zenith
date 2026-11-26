import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {seedSandboxFixtures} from "../backend/api/src/testing/fixtures.js";
import {lockMatchVerificationSnapshot} from "../backend/api/src/match-verification-snapshots.js";
import {createAuthorizedReplayReceipt} from "../backend/api/src/match-submission-access.js";
import {archiveRawMatchReceipt} from "../backend/api/src/replay-r2-archive.js";
import {processStructuredReplaySubmission,evaluateStoredMatchSubmissions} from "../backend/api/src/match-submission-processing.js";
import {recordMatchVerificationCase} from "../backend/api/src/match-verification-cases.js";

test("actual schema: waiting quorum, clean late evidence, immutable case history and stale revision rejection",async()=>{
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../backend/api/migrations/",import.meta.url);
 for(const f of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())sql.exec(readFileSync(new URL(f,dir),"utf8"));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)??null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return {meta:sql.prepare(query).run(...args)};}};}};},async batch(stmts){sql.exec("BEGIN");try{const results=[];for(const stmt of stmts)results.push(await stmt.run());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 const objects=new Map();
 const bucket={async head(k){return objects.get(k)??null;},async get(k){return objects.get(k)??null;},async put(k,bytes,opts){if(objects.has(k))return null;const body=bytes instanceof ArrayBuffer?bytes.slice(0):Uint8Array.from(bytes).buffer;const entry={size:body.byteLength,customMetadata:opts.customMetadata,body,async arrayBuffer(){return this.body.slice(0);}};objects.set(k,entry);return entry;}};
 const leagueId="Zenith";
 const seed=await seedSandboxFixtures({ZENITH_COMPETITION_ENVIRONMENT:"testing",OPS_CONTROL_DB:db},leagueId),matchId=seed.matchId;
 const snapshot={match:{matchId,seasonId:seed.seasonId,homeTeamKey:"sandbox-home",awayTeamKey:"sandbox-away"},rules:{formatKnown:true,expectedParticipants:4,mapCount:1},maps:{allowedUids:["school"]},players:seed.players.map(p=>({name:"Sandbox "+p.tmid,login:p.accountId,franchiseKey:p.team}))};
 await lockMatchVerificationSnapshot(db,{leagueId,matchId,snapshot,actorTmidNumber:900001});
 const players=seed.players.map((p,i)=>({name:"Sandbox "+p.tmid,team:i<2?1:2,finished:true,dnf:false,bestTime:20000+i,cpTimes:[0,20000+i],roundPoints:4-i,points:4-i,nbRespawns:0,respawnTimes:[]}));
 const exportData={maps:[{uid:"school",rounds:[{players},{isOnPodium:true,players,teamScores:[0,7,3]}]}]};
 const bytes=new TextEncoder().encode(JSON.stringify(exportData)).buffer;
 async function submit(i){
  const p=seed.players[i];
  const receipt=await createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId:p.discordId,franchiseKey:p.team,filename:"test.json",source:"recorder",retryKey:crypto.randomUUID()});
  assert.equal(receipt.ok,true);
  await archiveRawMatchReceipt(db,bucket,{leagueId,matchId,submissionId:receipt.submissionId,bytes});
  await processStructuredReplaySubmission(db,{leagueId,matchId,submissionId:receipt.submissionId,exportData,parserConfig:{expectedParticipants:4},bucket});
  return receipt.submissionId;
 }
 const home=await submit(0);
 const evaluate=()=>evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:true,bucket});
 const waiting=await evaluate();assert.equal(waiting.status,"blocked");assert.equal(waiting.case.staffInboxItemId,null);
 const away=await submit(2);
 const clean=await evaluate();assert.equal(clean.status,"pass");assert.equal(clean.case.revision,waiting.case.revision+1);
 assert.equal((await evaluate()).case.revision,clean.case.revision);
 // An input change invalidates the old pass even if the next evaluation reaches the same status.
 sql.prepare("UPDATE match_replay_submissions SET timing_status='late' WHERE submission_id=?").run(away);
 await assert.rejects(recordMatchVerificationCase(db,{leagueId,matchId,verification:clean.verification,reconciliation:clean.reconciliation,inputRevision:clean.inputRevision}),/verification_inputs_changed/);
 const raw=sql.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id=?").get(home);
 const entry=objects.get(raw.raw_object_key);
 new Uint8Array(entry.body)[0]^=1;
 const corrupted=await evaluate();assert.equal(corrupted.status,"blocked");assert.ok(corrupted.case.staffInboxItemId);
 const history=sql.prepare("SELECT revision,status FROM match_verification_history ORDER BY revision").all();
 assert.deepEqual(history.map(x=>x.status),["blocked","pass","blocked"]);
 assert.equal(sql.prepare("SELECT count(*) n FROM staff_inbox_items WHERE entity_type='match_verification'").get().n,1);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
