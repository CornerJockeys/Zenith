import {previewFfaObservationReview,recordFfaObservationReview,readFfaObservationReview} from '../backend/api/src/scrim-ffa-observation-review.js';
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {archiveScrimRecording,parsePendingScrimRecordings} from "../backend/api/src/scrim-recording-intake.js";
import {readScrimReconciliation} from "../backend/api/src/scrim-reconciliation.js";
import {recordScrimValidityPolicy} from "../backend/api/src/scrim-validity-policy.js";
import {confirmScrimActivation} from "../backend/api/src/scrim-plan-activation.js";
import {recordManualScrimRoom} from "../backend/api/src/scrim-manual-room-context.js";
import {readPlayerScrimCard} from "../backend/api/src/scrim-player-card.js";
import {readScrimEconomyInput} from "../backend/api/src/scrim-scoring-review.js";

const leagueId="Zenith",scrimId="fixture-scrim",seasonId="sandbox-weekend",queueKey="fixture-queue",scope={leagueId,scrimId};
const encode=x=>new TextEncoder().encode(JSON.stringify(x));
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const account=id=>"00000000-0000-4000-8000-"+String(id).padStart(12,"0");
const discord=id=>"100000000000000"+String(id).padStart(3,"0");
const uuid=id=>"10000000-0000-4000-8000-"+String(id).padStart(12,"0");
const names=readdirSync(new URL("../backend/api/migrations/",import.meta.url)).filter(n=>/^\d+_.*\.sql$/.test(n)).sort();
const migrations=names.map(n=>readFileSync(new URL("../backend/api/migrations/"+n,import.meta.url),"utf8"));

async function fixture({ffa=false}={}){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");
 for(const [i,m] of migrations.entries()){try{sql.exec(m);}catch(e){throw Error("migration "+names[i],{cause:e});}}
 const db={prepare(q){return {bind(...args){return {
  async first(){return sql.prepare(q).get(...args)??null;},
  async all(){return {results:sql.prepare(q).all(...args)};},
  async run(){return {meta:sql.prepare(q).run(...args)};}
 };}};}};
 const objects=new Map();
 const bucket={async head(k){return objects.get(k)??null},async get(k){return objects.get(k)??null},
  async put(k,b,o){if(objects.has(k))return null;const bytes=new Uint8Array(b instanceof ArrayBuffer?b.slice(0):b.slice().buffer);const obj={size:bytes.byteLength,customMetadata:{...o.customMetadata},arrayBuffer:async()=>bytes.slice().buffer};objects.set(k,obj);return obj;}};
 const now=Math.floor(Date.now()/1000),created=now-60;
 for(let id=1;id<=5;id++)sql.prepare("INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,created_at,updated_at,membership_status) VALUES(?,?,?,?,?,?,?,?,?,?,'active')").run(leagueId,id,discord(id),"Discord "+id,"Driver "+id,"https://trackmania.io/#/player/"+account(id),account(id),discord(5),created-60,created-60);
 sql.prepare("INSERT INTO seasons(league_id,season_id,name,status,created_by_tmid_number,created_at,updated_at) VALUES(?,?,?,'active',?,?,?)").run(leagueId,seasonId,"Fixture season",5,created-60,created-60);
 sql.prepare("INSERT INTO league_admins(league_id,tmid_number,status,granted_by_tmid_number,reason,granted_at,updated_at) VALUES(?,5,'active',5,'fixture',?,?)").run(leagueId,created-60,created-60);
 await recordScrimValidityPolicy(db,{leagueId,seasonId,queueKey,kind:"development",actorTmidNumber:5,input:{confirm:true,expectedRevision:0,effectiveAt:created-1,reason:"isolated fixture",rules:{enabled:true,teamSize:ffa?1:2,mapCount:1,minScoringRoundsPerMap:1,ratingAllowed:false,eligibilityPoints:0},scoring:ffa?{method:"ffa_map_placement_v1",dnfTreatment:"zero_only",dnfPenaltyMs:120000,tieTreatment:"average_time_then_review",minimumFinishesPerMap:1}:{method:"reported_round_points_sum_v1",dnfTreatment:"zero_only",tieTreatment:"allow_draw",minimumFinishesPerMap:1}}},{now:created-2});
 sql.prepare("INSERT INTO scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,created_at) VALUES(?,?,?,?,'development',?)").run(leagueId,scrimId,seasonId,queueKey,created);
 const participants=[1,2,3,4].map(id=>({tmidNumber:id,discordUserId:discord(id),accountId:account(id),name:"Driver "+id,side:ffa?"ABCD"[id-1]:id<=2?"A":"B"}));
 for(const p of participants)sql.prepare("INSERT INTO scrim_intake_participants VALUES(?,?,?)").run(leagueId,scrimId,p.tmidNumber);
 const plan={schema:"zenith.scrim-plan.v1",leagueId,scrimId,seasonId,queueKey,policy:"development",frozenAt:created,sidePolicyVersion:ffa?"ffa-slot-order-v1":"slot-order-v1",participants,maps:[{order:1,key:"map-one",uid:"map-one"}],scoringPolicy:null};
 const json=JSON.stringify(plan),planSha256=await hash(new TextEncoder().encode(json));
 sql.prepare("INSERT INTO scrim_frozen_plans VALUES(?,?,?,?,?)").run(leagueId,scrimId,json,planSha256,created);
 await confirmScrimActivation(db,{...scope,planSha256,startedAt:created+1},{now:created+2});
 await recordManualScrimRoom(db,{...scope,input:{confirm:true,roomName:"Fixture room",serverLogin:"fixture-room"}},{now:created+3});
 return {sql,db,bucket,objects,plan,now};
}
function journal(observer,{conflict=false,room="fixture-room",ffa=false}={}){
 const ctx={mapUid:"map-one",roundIndex:0,roundActive:true},entries=[
  ["session_open",{observedRoomId:room,roomIdentifierType:"server_login"}],
  ["room_context",{requestedSessionId:scrimId,sessionType:"scrims",observedServerLogin:room}],
  ["map_observed",{mapUid:"map-one"}],
  ["round_begin",{...ctx,partialStart:false}],
  ["race_context_observation",{...ctx,source:"mlfeed_race_and_teams_counters",startNewRace:1,roundNumber:0,rulesStartTimeMs:1000,warmupSignal:false}],
  ["team_context_observation",{...ctx,source:"mlfeed_teams_mm_v1",startNewRace:1,roundNumber:0,warmupSignal:false}]
 ];
 for(const id of observer===1?[1,2,3,4]:[4,3,2,1]){
  const p={...ctx,identityKey:"login:"+id,accountId:account(id),login:"login-"+id,displayName:"Driver "+id,raceStartTime:1000,spawnIndex:1,teamNumber:ffa?0:id<=2?2:1};
  entries.push(["player_observation",{...p,localPlayer:id===observer,playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment",totalPoints:0}]);
  entries.push(["finish_observation",{...p,finishEvidenceId:String(entries.length),finishTimeMs:1000+id+(conflict&&id===4?1:0),source:"mlfeed_explicit_finish",explicitFinish:true,attemptObservedInRound:true,roundAssociation:"observed_attempt",roundPoints:5-id,totalPoints:5-id}]);
 }
 entries.push(["round_end",{...ctx,boundary:"ui_podium",interrupted:false}],["podium",{mapUid:"map-one",reportedClanScores:ffa?null:[0,1,2]}],["capture_stopped",{}]);
 return {source:"zenith-recorder",schemaVersion:1,sessionId:scrimId,recordingId:uuid(observer),complete:true,eventCount:entries.length,events:entries.map(([kind,data],sequence)=>({kind,data,sequence,capturedAtMs:String(sequence*25)}))};
}
async function submit(f,id,{raw=journal(id),uploadUuid=uuid(id)}={}){
 return archiveScrimRecording(f.db,f.bucket,{...scope,actorTmid:id,uploadUuid,bytes:encode(raw).buffer,source:"recorder",discordUserId:discord(id)});
}
const reconcile=f=>readScrimReconciliation(f.db,f.bucket,scope);
function close(f){f.sql.prepare("INSERT INTO scrim_recording_room_close_fences(league_id,scrim_id,room_revision,closed_at) VALUES(?,?,0,?)").run(leagueId,scrimId,f.now);}
async function assertNoCredit(f){
 assert.equal(f.sql.prepare("SELECT count(*) AS n FROM scrim_accepted_results").get().n,0);
 const economy=await readScrimEconomyInput(f.db,scope);
 assert.equal(economy.ratingAllowed,false);assert.equal(economy.eligibilityPointsAllowed,false);
}
test("migrated SQLite and in-memory R2: archive retry, closure, parse, reconcile, late conflicting receipt",async()=>{
 const f=await fixture();
 try{
  const a=await submit(f,1),b=await submit(f,3);
  assert.equal(a.archived,true);assert.notEqual(a.sha256,b.sha256);
  assert.deepEqual(await submit(f,1),a);assert.equal(f.objects.size,2);
  await assert.rejects(submit(f,1,{raw:journal(1,{conflict:true})}),/retry_identity_conflict/);
  assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,0);
  close(f);
  assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,2);
  assert.equal(f.objects.size,4);
  const report=await reconcile(f);
  assert.equal(report.recorderComparison?.status,"observational_agreement",JSON.stringify(report.recorderComparison));
  assert.deepEqual(report.recorderComparison.candidate.sidePoints,{A:7,B:3});
  assert.deepEqual(report.recorderComparison.nativePodiumObservations,[{mapIndex:0,uid:"map-one",reportedClanScores:[0,1,2],reportedWinningClan:null,reportedRoundNumber:null,official:false}]);
  assert.equal(report.acceptanceReady,false);assert.equal(report.competitiveCreditAllowed,false);
  assert.ok(report.receipts.every(r=>r.integrity==="verified"));
  const owner={...scope,tmidNumber:1,discordUserId:discord(1),environment:"testing"};
  const card=await readPlayerScrimCard(f.db,f.bucket,owner);
  assert.equal(card.state,"development_observations");
  assert.deepEqual(card.performance.sidePoints,{A:7,B:3});
  assert.equal(Object.hasOwn(card.performance,"outcome"),false);
  assert.equal(card.competitiveCreditConfirmed,false);
  assert.equal(card.performance.players.length,4);
  await assert.rejects(readPlayerScrimCard(f.db,f.bucket,{...owner,tmidNumber:5,discordUserId:discord(5)}),/scrim_card_not_found/);
  await assertNoCredit(f);
  const late=await submit(f,4,{raw:journal(4,{conflict:true})});
  assert.equal((await reconcile(f)).recorderComparison.status,"review");
  assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,1);
  const changed=await reconcile(f);assert.ok(changed.evidenceRevision>report.evidenceRevision);
  assert.ok(changed.recorderComparison.findings.some(x=>x.code==="recorder_comparison_disagreement"));
  assert.equal(changed.recorderComparison.candidate,null);
  assert.equal(changed.receipts.length,3);assert.ok(changed.receipts.some(r=>r.receiptId===late.receiptId));
  assert.equal(f.objects.size,6);await assertNoCredit(f);
  const stale=await readPlayerScrimCard(f.db,f.bucket,owner);
  assert.equal(stale.state,"development_review_required");assert.equal(stale.performance,null);
  assert.equal(f.sql.prepare("PRAGMA foreign_key_check").all().length,0);
 }finally{f.sql.close();}
});
test("migrated storage: identical receipts retained and tampered evidence prevents agreement",async()=>{
 const f=await fixture();
 try{
  const raw=journal(1),a=await submit(f,1,{raw}),b=await submit(f,3,{raw});
  assert.equal(a.sha256,b.sha256);assert.notEqual(a.receiptId,b.receiptId);
  close(f);assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,2);
  const report=await reconcile(f);
  assert.equal(report.receipts.length,2);assert.equal(report.recorderComparison.status,"review");
  assert.ok(report.recorderComparison.findings.some(x=>x.code==="recorder_comparison_opposing_distinct_content_required"));
  const row=f.sql.prepare("SELECT raw_object_key FROM scrim_recording_receipts WHERE receipt_id=?").get(a.receiptId);
  f.objects.get(row.raw_object_key).arrayBuffer=async()=>encode({tampered:true}).buffer;
  const bad=await reconcile(f);assert.ok(bad.findings.some(x=>x.code==="scrim_raw_integrity_failure"));
  assert.equal(bad.recorderComparison?.candidate,null);
  await assertNoCredit(f);
 }finally{f.sql.close();}
});

test("native scoreboard disagreement blocks agreement despite equal player award totals",async()=>{
 const f=await fixture();
 try{
  await submit(f,1);
  const raw=journal(3);raw.events.find(e=>e.kind==="podium").data.reportedClanScores=[0,2,1];
  await submit(f,3,{raw});close(f);
  assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,2);
  const report=await reconcile(f);
  assert.deepEqual(report.receipts.map(r=>r.recorderCandidate.candidate.sidePoints),[{A:7,B:3},{A:7,B:3}]);
  assert.equal(report.recorderComparison.status,"review");
  assert.ok(report.recorderComparison.findings.some(x=>x.code==="recorder_comparison_disagreement"));
  assert.equal(report.recorderComparison.nativePodiumObservations,null);
  await assertNoCredit(f);
 }finally{f.sql.close();}
});

test('full FFA recorder storage: matching independent recordings, staff review, stale late evidence and no credit',async()=>{
 const f=await fixture({ffa:true}),a={...scope,actorTmidNumber:5};
 try{
  await submit(f,1,{raw:journal(1,{ffa:true})});await submit(f,4,{raw:journal(4,{ffa:true})});
  close(f);assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,2);
  const report=await reconcile(f);
  assert.equal(report.recorderComparison?.status,'observational_agreement',JSON.stringify(report.recorderComparison));
  assert.deepEqual(report.recorderComparison.candidate.finishOrder.map(x=>x.tmidNumber),[1,2,3,4]);
  const p=await previewFfaObservationReview(f.db,f.bucket,a);
  assert.equal(p.reviewReady,true,JSON.stringify(p.blockers));assert.equal(p.acceptanceReady,false);
  assert.ok(p.preview.authorityBlockers.includes('recorder_independence_not_verified'));
  await assert.rejects(previewFfaObservationReview(f.db,f.bucket,{...a,actorTmidNumber:1}),/league_admin_required/);
  f.sql.prepare("INSERT INTO league_admins(league_id,tmid_number,status,granted_by_tmid_number,reason,granted_at,updated_at) VALUES(?,1,'active',5,'fixture',?,?)").run(leagueId,f.now,f.now);
  assert.ok((await previewFfaObservationReview(f.db,f.bucket,{...a,actorTmidNumber:1})).blockers.includes('scrim_independent_reviewer_required'));
  const input={confirm:true,attestIndependentReview:true,attestNoCredit:true,expectedRevision:p.preview.evidenceRevision,previewHash:p.previewHash,reason:'Reviewed corroborated FFA observations'};
  await assert.rejects(recordFfaObservationReview(f.db,f.bucket,{...a,input:{...input,previewHash:'0'.repeat(64)}}),/scrim_ffa_review_context_changed/);
  const saved=await recordFfaObservationReview(f.db,f.bucket,{...a,input},{now:f.now+1});
  assert.equal(saved.status,'reviewed_observation');assert.equal(saved.competitiveCreditAllowed,false);
  assert.deepEqual(await recordFfaObservationReview(f.db,f.bucket,{...a,input},{now:f.now+2}),saved);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM scrim_ffa_observation_reviews').get().n,1);
  assert.throws(()=>f.sql.exec('DELETE FROM scrim_ffa_observation_reviews'),/scrim_ffa_review_immutable/);
  await assertNoCredit(f);
  await submit(f,3,{raw:journal(3,{ffa:true,conflict:true})});await parsePendingScrimRecordings(f.db,f.bucket,leagueId);
  assert.equal((await readFfaObservationReview(f.db,f.bucket,a)).status,'stale_evidence');
  assert.equal((await previewFfaObservationReview(f.db,f.bucket,a)).reviewReady,false);
  await assertNoCredit(f);
 }finally{f.sql.close()}
});
test('FFA unknown/eliminated outcomes are not invented as DNF, and single recordings cannot qualify',async()=>{
 const f=await fixture({ffa:true});
 try{
  const raw=journal(1,{ffa:true}),finish=raw.events.find(e=>e.kind==='finish_observation');
  finish.data.explicitFinish=false;finish.data.source='observed_finish';
  await submit(f,1,{raw});close(f);await parsePendingScrimRecordings(f.db,f.bucket,leagueId);
  const p=await previewFfaObservationReview(f.db,f.bucket,{...scope,actorTmidNumber:5});
  assert.equal(p.reviewReady,false);assert.equal(p.preview.candidate,null);
  await assertNoCredit(f);
 }finally{f.sql.close()}
});

test("multiple JSON fragments per map remain separate receipts and reconcile per submitter",async()=>{
 const f=await fixture();
 try{
  const players=[1,2,3,4].map(id=>({name:"Driver "+id,login:account(id),team:id<=2?1:2,finished:true,dnf:false,roundPoints:5-id,points:5-id,bestTime:1000+id}));
  const scoring={endTime:100,isOnPodium:false,players};
  const podium={endTime:101,isOnPodium:true,players,teamScores:[0,7,3]};
  for(const id of [1,3]){
   for(const [part,rounds] of [[0,[scoring]],[1,[podium]]]){
    const raw={name:"fragment "+id+" "+part,sessionId:scrimId,maps:[{uid:"map-one",name:"Map",rounds}]};
    await archiveScrimRecording(f.db,f.bucket,{...scope,actorTmid:id,uploadUuid:uuid(id*10+part),bytes:encode(raw).buffer,source:"manual",discordUserId:discord(id)});
   }
  }
  close(f);
  assert.equal((await parsePendingScrimRecordings(f.db,f.bucket,leagueId)).parsed,4);
  const report=await readScrimReconciliation(f.db,f.bucket,{...scope,scoringSelection:[{mapIndex:0,rounds:[{roundIndex:0,kind:"scoring"}]}]});
  assert.equal(report.receipts.length,4);
  assert.deepEqual(report.fragmentAssembly.map(x=>[x.status,x.receiptIds.length]),[["assembled",2],["assembled",2]]);
  assert.equal(report.scoringPreview.status,"candidate_agreement",JSON.stringify(report.scoringPreview));
  assert.equal(report.competitiveCreditAllowed,false);
 }finally{f.sql.close();}
});
