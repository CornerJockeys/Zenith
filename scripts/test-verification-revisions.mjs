import {upsertLeagueSetting,getLeagueSettings} from "../backend/api/src/league-config.js";
import {normalizeCompetitionPolicy,normalizeDivisionRoster,recordSeasonCompetitionPolicy,recordSeasonDivisionRoster,resolveSeasonCompetitionContext} from "../backend/api/src/season-competition-policy.js";
import {listCompetitionEvents,readCompetitionEvent} from "../backend/api/src/league-competition-events.js";
import {claimAutomaticPublicationAttempts,finishAutomaticPublicationAttempt} from "../backend/api/src/automatic-publication-queue.js";
import {attemptAutomaticMatchPublication,processAutomaticMatchPublications} from "../backend/api/src/match-publication.js";
import {automaticPublicationBlockers,AUTO_ACCEPTED_PARSERS} from "../backend/api/src/automatic-publication-policy.js";
import {actOnVerificationCase,readVerificationStaffCase} from "../backend/api/src/match-verification-staff.js";
import {processSubmissionNotices} from "../backend/api/src/match-submission-notices.js";
import {readMatchSubmissionStatus} from "../backend/api/src/match-submission-status.js";
import {recordStaffMatchCompletion,readCompletionState} from "../backend/api/src/submission-timing.js";
import {archiveAuditedMatchReceipt} from "../backend/api/src/match-submission-audit.js";
import {recordReviewedMatchPermissionInputs,getLatestMatchPermissionInputs} from "../backend/api/src/match-permission-inputs.js";
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {seedSandboxFixtures} from "../backend/api/src/testing/fixtures.js";
import {lockMatchVerificationSnapshot} from "../backend/api/src/match-verification-snapshots.js";
import {createAuthorizedReplayReceipt} from "../backend/api/src/match-submission-access.js";
import {archiveRawMatchReceipt} from "../backend/api/src/replay-r2-archive.js";
import {processStructuredReplaySubmission,evaluateStoredMatchSubmissions,compareStoredMatchEvidence} from "../backend/api/src/match-submission-processing.js";
import {previewVerificationSnapshot,confirmVerificationSnapshot} from "../backend/api/src/match-verification-admin.js";
import {previewAdministrativePush,publishAdministrativePush,publishVerifiedMatch} from "../backend/api/src/match-publication.js";
import {recordMatchVerificationCase} from "../backend/api/src/match-verification-cases.js";

async function fixture(maxMigration=Infinity){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../backend/api/migrations/",import.meta.url);
 for(const f of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)&&Number(x.split("_")[0])<=maxMigration).sort())sql.exec(readFileSync(new URL(f,dir),"utf8"));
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
 async function submit(i,data=exportData){
  const p=seed.players[i];
  const receipt=await createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId:p.discordId,franchiseKey:p.team,filename:"test.json",source:"recorder",retryKey:crypto.randomUUID()});
  assert.equal(receipt.ok,true);
  await archiveRawMatchReceipt(db,bucket,{leagueId,matchId,submissionId:receipt.submissionId,bytes:data===exportData?bytes:new TextEncoder().encode(JSON.stringify(data)).buffer});
  await processStructuredReplaySubmission(db,{leagueId,matchId,submissionId:receipt.submissionId,exportData:data,parserConfig:{expectedParticipants:4},bucket});
  return receipt.submissionId;
 }
 return {sql,db,bucket,leagueId,matchId,seed,submit};
}
test("actual schema: waiting quorum, clean late evidence, immutable case history and stale revision rejection",async()=>{
 const {sql,db,bucket,leagueId,matchId,submit}=await fixture();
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
 const entry=await bucket.get(raw.raw_object_key);
 new Uint8Array(entry.body)[0]^=1;
 const corrupted=await evaluate();assert.equal(corrupted.status,"blocked");assert.ok(corrupted.case.staffInboxItemId);
 const history=sql.prepare("SELECT revision,status FROM match_verification_history ORDER BY revision").all();
 assert.deepEqual(history.map(x=>x.status),["blocked","pass","blocked"]);
 assert.equal(sql.prepare("SELECT count(*) n FROM staff_inbox_items WHERE entity_type='match_verification'").get().n,1);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

async function prepareScheduled(f){
 const {sql,leagueId,matchId}=f;
 const now=Math.floor(Date.now()/1000);
 sql.prepare("INSERT INTO league_admins(league_id,tmid_number,status,granted_by_tmid_number,granted_at,updated_at) VALUES(?,900001,'active',900001,?,?)").run(leagueId,now,now);
 sql.prepare("UPDATE season_roster_memberships SET joined_at=? WHERE league_id=?").run(now-1000,leagueId);
 sql.prepare("UPDATE matches SET status='scheduled',scheduled_start_at=?,schedule_version=1 WHERE league_id=? AND match_id=?").run(now-60,leagueId,matchId);
 return {leagueId,matchId,actorTmidNumber:900001,bucket:f.bucket};
}
test("snapshot confirmation is canonical, immutable and invalidated by settings changes",async()=>{
 const f=await fixture(),{sql,db,leagueId,seed}=f,args=await prepareScheduled(f);
 const preview=()=>previewVerificationSnapshot(db,args);
 const set=(k,v)=>sql.prepare("INSERT INTO league_settings(league_id,setting_key,setting_json,updated_at) VALUES(?,?,?,1) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json").run(leagueId,k,JSON.stringify(v));
 const lock=p=>confirmVerificationSnapshot(db,{...args,input:{confirm:true,reason:"Reviewed rules",attestHistorical:true,expectedVersion:p.expectedVersion,previewHash:p.previewHash}});
 assert.equal((await preview()).ready,false);
 sql.prepare("INSERT INTO league_maps(league_id,map_id,map_uid,name,created_by_tmid_number,created_at,updated_at) VALUES(?,'map','school','School',900001,1,1)").run(leagueId);
 sql.prepare("INSERT INTO season_maps(league_id,season_id,map_id,round_key,assigned_by_tmid_number,assigned_at,updated_at) VALUES(?,?,'map','week-1',900001,1,1)").run(leagueId,seed.seasonId);
 set("match.format.map_count",1);
 const p=await preview();assert.equal(p.ready,true);assert.equal(p.candidate.rules.expectedParticipants,4);assert.equal(p.requiresHistoricalAttestation,true);
 await assert.rejects(confirmVerificationSnapshot(db,{...args,input:{confirm:true,reason:"Reviewed",expectedVersion:p.expectedVersion,previewHash:p.previewHash}}),/historical_attestation_required/);
 set("match.format.map_count",2);
 await assert.rejects(lock(p),/verification_inputs_changed/);
 const result=await lock(await preview());assert.equal(result.version,"2");
 assert.throws(()=>sql.prepare("UPDATE match_verification_snapshots SET snapshot_json='{}' WHERE snapshot_id=?").run(result.snapshotId),/verification_snapshot_immutable/);
 set("verification.enforce_usage",true);
 assert.ok((await preview()).blockers.includes("player_usage"));
 assert.equal(sql.prepare("SELECT count(*) n FROM verification_snapshot_actions").get().n,1);
 sql.close();
});
test("normal publication atomically transitions scheduled match, rejects stale and duplicate attempts",async()=>{
 const f=await fixture(),{sql,db,submit}=f,args=await prepareScheduled(f);
 await submit(0);await submit(2);
 const evaluate=()=>evaluateStoredMatchSubmissions(db,{...args,persist:true});
 const pass=await evaluate();assert.equal(pass.status,"pass");
 await submit(1);
 await assert.rejects(publishVerifiedMatch(db,{...args,expectedRevision:pass.case.revision}),/verification_changed_before_publication/);
 const latest=await evaluate();
 const result=await publishVerifiedMatch(db,{...args,expectedRevision:latest.case.revision});
 assert.equal(result.publicationMethod,"normal");
 assert.equal(sql.prepare("SELECT status FROM matches WHERE match_id=?").get(args.matchId).status,"played");
 assert.equal(sql.prepare("SELECT count(*) n FROM match_publications").get().n,1);
 await assert.rejects(publishVerifiedMatch(db,{...args,expectedRevision:latest.case.revision}),/verification_changed_before_publication|already_published_or_conditions_changed/);
 sql.close();
});
test("Admin Push preserves actual blocked verdict and publishes only the reviewed receipt",async()=>{
 const f=await fixture(),{sql,db,submit,bucket}=f,args=await prepareScheduled(f);
 const sourceSubmissionId=await submit(0);
 const waiting=await evaluateStoredMatchSubmissions(db,{...args,persist:true});
 assert.equal(waiting.status,"blocked");
 const preview=()=>previewAdministrativePush(db,{...args,sourceSubmissionId});
 const p=await preview();assert.equal(p.ready,true,JSON.stringify(p.blockers));assert.equal(p.verifierStatus,"blocked");
 const confirm=input=>publishAdministrativePush(db,{...args,input:{confirm:true,reason:"Opposing submission unavailable",sourceSubmissionId,expectedRevision:p.expectedRevision,previewHash:p.previewHash,...input}});
 await assert.rejects(confirm({previewHash:"wrong"}),/verification_inputs_changed/);
 const key=sql.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id=?").get(sourceSubmissionId).raw_object_key;
 const raw= new Uint8Array((await bucket.get(key)).body);raw[0]^=1;
 assert.equal((await preview()).ready,false);
 await assert.rejects(confirm({}),/administrative_push_blocked/);
 raw[0]^=1;
 const result=await confirm({});
 assert.equal(result.publicationMethod,"administrative_push");assert.equal(result.verifierStatus,"blocked");
 const row=sql.prepare("SELECT publication_method,source_submission_id,verifier_status,override_reason,review_json FROM match_publications").get();
 assert.equal(row.source_submission_id,sourceSubmissionId);assert.equal(row.verifier_status,"blocked");
 assert.ok(JSON.parse(row.review_json).findings.some(f=>f.code==="independent_submission_quorum_missing"));
 assert.equal(sql.prepare("SELECT status FROM match_verification_cases").get().status,"blocked");
 assert.equal(sql.prepare("SELECT status FROM matches WHERE match_id=?").get(args.matchId).status,"played");
 await assert.rejects(confirm({}),/administrative_push_blocked/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("actual schema: archived recorder journal is parsed for review, never quorum or Admin Push",async()=>{
 const f=await fixture(),{sql,db,submit}=f,args=await prepareScheduled(f);
 const events=[
  ["session_open",{}],["map_observed",{mapUid:"school"}],
  ["round_begin",{mapUid:"school",roundIndex:0,partialStart:false}],
  ["round_end",{mapUid:"school",roundIndex:0,interrupted:false}],["capture_stopped",{}]
 ].map(([kind,data],sequence)=>({kind,data,sequence,capturedAtMs:String(sequence)}));
 const journal={source:"zenith-recorder",schemaVersion:1,sessionId:args.matchId,recordingId:"journal-1",complete:true,eventCount:events.length,events};
 const sourceSubmissionId=await submit(0,journal);
 await submit(2,{...journal,recordingId:"journal-2"});
 const result=await evaluateStoredMatchSubmissions(db,{...args,persist:true});
 assert.equal(result.status,"blocked");
 assert.equal(result.reconciliation.creditedSubmissionIds.length,0);
 assert.equal(sql.prepare("SELECT status FROM match_replay_submissions WHERE submission_id=?").get(sourceSubmissionId).status,"parsed");
 const preview=await previewAdministrativePush(db,{...args,sourceSubmissionId});
 assert.equal(preview.ready,false);assert.ok(preview.blockers.includes("recorder_observation_only"));
 await assert.rejects(publishAdministrativePush(db,{...args,input:{confirm:true,reason:"test",sourceSubmissionId,expectedRevision:preview.expectedRevision,previewHash:preview.previewHash}}),/administrative_push_blocked/);
 assert.equal(sql.prepare("SELECT count(*) n FROM match_publications").get().n,0);
 sql.close();
});

test("cross-format diagnostic uses scoped immutable raw evidence without changing case or publication",async()=>{
 const f=await fixture(),{sql,db,bucket,leagueId,matchId,submit}=f;
 const a={name:"Sandbox",finished:true,dnf:false,team:1,points:0,roundPoints:3,nbRespawns:0,respawnTimes:[],cpTimes:[0,220],bestTime:190};
 const legacy={maps:[{uid:"school",rounds:[{players:[a]},{isOnPodium:true,teamScores:[0,1,0],players:[{...a,points:3,roundPoints:0,wsid:"account",login:"login"}]}]}]};
 const ctx={mapUid:"school",roundIndex:0,roundActive:true};
 const p={identityKey:"login:login",accountId:"account",login:"login",displayName:"Sandbox",raceStartTime:1000,spawnIndex:1,teamNumber:1};
 const entries=[
 ["session_open",{}],["map_observed",{mapUid:"school"}],["round_begin",{...ctx,partialStart:false}],
 ["race_context_observation",{...ctx,source:"mlfeed_race_and_teams_counters",startNewRace:7,roundNumber:0,rulesStartTimeMs:1000,warmupSignal:false}],
 ["team_context_observation",{...ctx,source:"mlfeed_teams_mm_v1",startNewRace:7,roundNumber:0,warmupSignal:false}],
 ["player_observation",{...ctx,...p,playerIsRacing:true,reportedFinished:false,reportedEliminated:false,participantEvidence:"race_activity_observed_in_segment",totalPoints:0}],
 ["finish_observation",{...ctx,...p,finishEvidenceId:"6",finishTimeMs:220,explicitFinish:true,source:"mlfeed_explicit_finish",roundAssociation:"observed_attempt",attemptObservedInRound:true,checkpointTimes:[0,220],roundPoints:3,totalPoints:3,respawnRequests:0}],
 ["round_end",{...ctx,boundary:"ui_end_round",interrupted:false}],["podium",{...ctx,reportedClanScores:[0,1,0]}],["capture_stopped",{}]];
 const events=entries.map(([kind,data],sequence)=>({kind,data,sequence,capturedAtMs:String(sequence*25)}));
 const journal={source:"zenith-recorder",schemaVersion:1,sessionId:matchId,recordingId:"journal-comparison",complete:true,eventCount:events.length,events};
 const legacySubmissionId=await submit(0,legacy),recorderSubmissionId=await submit(2,journal);
 const args={leagueId,matchId,legacySubmissionId,recorderSubmissionId,bucket};
 const before=sql.prepare("SELECT verification_input_revision FROM matches WHERE match_id=?").get(matchId);
 const diagnostic=await compareStoredMatchEvidence(db,args);
 assert.equal(diagnostic.status,"insufficient_evidence");assert.equal(diagnostic.coverage.playersMatched,1);
 assert.equal(diagnostic.coverage.fieldsDisagreed,0);assert.equal(diagnostic.official,false);
 assert.deepEqual(sql.prepare("SELECT verification_input_revision FROM matches WHERE match_id=?").get(matchId),before);
 assert.equal(sql.prepare("SELECT count(*) n FROM match_publications").get().n,0);
 await assert.rejects(compareStoredMatchEvidence(db,{...args,legacySubmissionId:"not-in-match"}),/submission_receipt_not_found/);
 const key=sql.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id=?").get(legacySubmissionId).raw_object_key;
 new Uint8Array((await bucket.get(key)).body)[0]^=1;
 await assert.rejects(compareStoredMatchEvidence(db,args),/comparison_evidence_corrupt/);
 sql.close();
});

test("match-effective permission inputs preserve historical roster, unknowns, and invalidate locked snapshots on revision",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,seed}=f,args=await prepareScheduled(f);
 const set=(k,v)=>sql.prepare("INSERT INTO league_settings(league_id,setting_key,setting_json,updated_at) VALUES(?,?,?,1) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json").run(leagueId,k,JSON.stringify(v));
 sql.prepare("INSERT INTO league_maps(league_id,map_id,map_uid,name,created_by_tmid_number,created_at,updated_at) VALUES(?,'map','school','School',900001,1,1)").run(leagueId);
 sql.prepare("INSERT INTO season_maps(league_id,season_id,map_id,round_key,assigned_by_tmid_number,assigned_at,updated_at) VALUES(?,?,'map','week-1',900001,1,1)").run(leagueId,seed.seasonId);
 set("match.format.map_count",1);set("verification.enforce_eligibility",true);set("verification.enforce_usage",true);set("verification.enforce_skill_divisions",true);
 const preview=()=>previewVerificationSnapshot(db,args);
 const record=input=>recordReviewedMatchPermissionInputs(db,{...args,input});
 const draft=async(revision=0)=>{
  const p=await preview();
  return {confirm:true,attestHistorical:true,expectedRevision:revision,expectedInputRevision:p.inputRevision,expectedSourceGeneration:p.sourceGeneration,
   effectiveAt:p.candidate.match.scheduledStartAt,scheduleVersion:p.candidate.match.scheduleVersion,
   reason:"Reviewed historical permissions",sourceReference:"synthetic historical record",policyVersion:"test-policy-v1",
   format:"2v2",skillDivision:"ML",players:seed.players.map((x,i)=>({tmidNumber:x.tmid,franchiseKey:x.team,accountId:x.accountId,division:"ML",eligible:i===0?null:true,usageAllowed:true}))};
 };
 const p0=await preview();assert.ok(p0.blockers.includes("player_eligibility"));assert.ok(p0.blockers.includes("player_usage"));
 let input=await draft();
 await assert.rejects(record({...input,format:"3v3"}),/permission_fixture_scope_mismatch/);
 await assert.rejects(record({...input,players:input.players.slice(1)}),/permission_roster_coverage_required/);
 await assert.rejects(recordReviewedMatchPermissionInputs(db,{...args,actorTmidNumber:900002,input}),/league_admin_required/);
 const first=await record(input);assert.equal(first.revision,1);
 assert.ok((await preview()).blockers.includes("player_eligibility"));
 assert.ok(!(await preview()).blockers.includes("player_usage"));
 assert.throws(()=>sql.prepare("UPDATE match_permission_inputs SET reason='rewrite'").run(),/permission_inputs_immutable/);
 await assert.rejects(record(input),/verification_inputs_changed/);
 const now=Math.floor(Date.now()/1000);
 sql.prepare("UPDATE season_roster_memberships SET status='ended',left_at=?,updated_at=? WHERE league_id=? AND tmid_number=?").run(now,now,leagueId,seed.players[0].tmid);
 input=await draft(1);input.players[0].eligible=false;
 const second=await record(input);assert.equal(second.revision,2);
 const p=await preview();assert.equal(p.ready,true,JSON.stringify(p.blockers));
 assert.equal(p.candidate.match.format,"2v2");assert.equal(p.candidate.match.skillDivision,"ML");
 assert.equal(p.candidate.players.find(x=>x.tmidNumber===seed.players[0].tmid).eligible,false);
 assert.equal(p.candidate.resolution.permissionInputs.source,"staff_reviewed");
 const lock=await confirmVerificationSnapshot(db,{...args,input:{confirm:true,reason:"Review",attestHistorical:true,expectedVersion:p.expectedVersion,previewHash:p.previewHash}});
 assert.equal(lock.version,"2");
 input=await draft(2);input.players[0].eligible=true;
 await record(input);
 const evaluation=await evaluateStoredMatchSubmissions(db,{...args,persist:false});
 assert.ok(evaluation.verification.findings.some(x=>x.code==="permission_inputs_snapshot_stale"));
 assert.equal((await getLatestMatchPermissionInputs(db,leagueId,matchId)).revision,3);
 sql.prepare("UPDATE matches SET schedule_version=schedule_version+1,scheduled_start_at=scheduled_start_at+1 WHERE league_id=? AND match_id=?").run(leagueId,matchId);
 const changed=await preview();assert.equal(changed.candidate.resolution.permissionInputs.applicable,false);
 assert.ok(changed.blockers.includes("player_eligibility"));assert.ok(changed.blockers.includes("player_usage"));
 assert.equal(sql.prepare("SELECT count(*) n FROM match_permission_inputs").get().n,3);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("locked room assignment changes invalidate snapshot, not a normal ready-to-closed transition",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,seed}=f,args=await prepareScheduled(f);
 sql.prepare("INSERT INTO league_maps(league_id,map_id,map_uid,name,created_by_tmid_number,created_at,updated_at) VALUES(?,'map','school','School',900001,1,1)").run(leagueId);
 sql.prepare("INSERT INTO season_maps(league_id,season_id,map_id,round_key,assigned_by_tmid_number,assigned_at,updated_at) VALUES(?,?,'map','week-1',900001,1,1)").run(leagueId,seed.seasonId);
 sql.prepare("INSERT INTO league_settings(league_id,setting_key,setting_json,updated_at) VALUES(?,'match.format.map_count','1',1) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json").run(leagueId);
 const preview=()=>previewVerificationSnapshot(db,args);
 const p0=await preview();assert.equal(p0.ready,true,JSON.stringify(p0.blockers));
 sql.prepare("INSERT INTO match_room_assignments(league_id,match_id,provider,activity_id,expected_server_login,expected_room_name,status,updated_at) VALUES(?,?,'nadeo','activity-one','server-one','Room one','ready',1)").run(leagueId,matchId);
 await assert.rejects(confirmVerificationSnapshot(db,{...args,input:{confirm:true,attestHistorical:true,reason:"Review",expectedVersion:p0.expectedVersion,previewHash:p0.previewHash}}),/verification_inputs_changed/);
 const p=await preview();assert.equal(p.candidate.expectedRoom.serverLogin,"server-one");
 await confirmVerificationSnapshot(db,{...args,input:{confirm:true,attestHistorical:true,reason:"Review",expectedVersion:p.expectedVersion,previewHash:p.previewHash}});
 sql.prepare("UPDATE match_room_assignments SET status='closed',updated_at=2 WHERE league_id=? AND match_id=?").run(leagueId,matchId);
 const evaluate=()=>evaluateStoredMatchSubmissions(db,{...args,persist:false});
 assert.ok(!(await evaluate()).verification.findings.some(f=>f.code==="expected_room_snapshot_stale"));
 sql.prepare("UPDATE match_room_assignments SET expected_server_login='server-two',updated_at=3 WHERE league_id=? AND match_id=?").run(leagueId,matchId);
 assert.ok((await evaluate()).verification.findings.some(f=>f.code==="expected_room_snapshot_stale"));
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("receipt audit retains retries, archive failures and status transitions without rewriting receipt times",async()=>{
 const f=await fixture(),{sql,db,bucket,leagueId,matchId,seed}=f;
 const p=seed.players[0];
 const receipt=await createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId:p.discordId,franchiseKey:p.team,filename:"audit.json",source:"recorder",retryKey:crypto.randomUUID()});
 assert.equal(receipt.ok,true);
 const scope={leagueId,matchId,submissionId:receipt.submissionId,bytes:new TextEncoder().encode("{}").buffer};
 const original=sql.prepare("SELECT created_at FROM match_replay_submissions WHERE submission_id=?").get(scope.submissionId).created_at;
 const put=bucket.put;bucket.put=async()=>{throw Error("temporary storage error");};
 await assert.rejects(archiveAuditedMatchReceipt(db,bucket,scope),/temporary storage error/);
 bucket.put=put;
 const a=await archiveAuditedMatchReceipt(db,bucket,scope);
 await archiveAuditedMatchReceipt(db,bucket,scope);
 await assert.rejects(archiveAuditedMatchReceipt(db,bucket,{...scope,bytes:new TextEncoder().encode("different").buffer}),/receipt_evidence_conflict/);
 const events=sql.prepare("SELECT kind,attempt_id,details_json FROM match_submission_audit WHERE submission_id=? ORDER BY event_id").all(scope.submissionId);
 assert.equal(events.filter(e=>e.kind==="receipt_created").length,1);
 assert.equal(events.filter(e=>e.kind==="archive_attempt_started").length,4);
 assert.equal(events.filter(e=>e.kind==="archive_attempt_succeeded").length,2);
 assert.equal(events.filter(e=>e.kind==="archive_attempt_failed").length,2);
 for(const e of events.filter(e=>e.kind==="archive_attempt_started"))assert.equal(events.filter(x=>x.attempt_id===e.attempt_id).length,2);
 assert.ok(events.some(e=>e.kind==="receipt_state_changed"&&JSON.parse(e.details_json).after.sha256===a.sha256));
 const row=sql.prepare("SELECT created_at,raw_archived_at FROM match_replay_submissions WHERE submission_id=?").get(scope.submissionId);
 assert.equal(row.created_at,original);assert.ok(row.raw_archived_at>0);
 assert.throws(()=>sql.prepare("UPDATE match_submission_audit SET details_json='{}'").run(),/submission_audit_immutable/);
 assert.throws(()=>sql.prepare("UPDATE match_replay_submissions SET created_at=created_at+1 WHERE submission_id=?").run(scope.submissionId),/submission_received_at_immutable/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("current-schedule submission status distinguishes team confirmation, completion and archived evidence",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,submit,seed}=f,args=await prepareScheduled(f);
 const readMatch=()=>sql.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").get(leagueId,matchId);
 const confirmations=[{teamKey:seed.players[0].team,actorTmidNumber:seed.players[0].tmid,response:"played"},{teamKey:seed.players[2].team,actorTmidNumber:seed.players[2].tmid,response:"played"}];
 const read=(c=confirmations)=>readMatchSubmissionStatus(db,leagueId,readMatch(),c);
 const first=await read();assert.equal(first.bothPlayed,true);assert.equal(first.completion,null);assert.equal(first.submissionDeadlineAt,null);
 assert.ok(first.teams.every(t=>t.state==="missing"));
 assert.equal((await read([confirmations[0],{...confirmations[1],actorTmidNumber:confirmations[0].actorTmidNumber}])).bothPlayed,false);
 const home=await submit(0);assert.equal((await read()).teams[0].state,"parsed_pending_verification");
 const now=Math.floor(Date.now()/1000);
 const completion=await recordStaffMatchCompletion(db,{...args,completedAt:now-10,expectedRevision:0,expectedScheduleVersion:1,reason:"Reviewed actual finish",now});
 assert.equal(completion.deadline,now+290);assert.equal((await read()).deadlineState,"open");
 assert.equal(sql.prepare("SELECT receipt_schedule_version FROM match_replay_submissions WHERE submission_id=?").get(home).receipt_schedule_version,1);
 sql.prepare("UPDATE matches SET schedule_version=2,scheduled_start_at=? WHERE league_id=? AND match_id=?").run(now,leagueId,matchId);
 const next=await read([]);
 assert.equal(next.bothPlayed,false);assert.equal(next.submissionDeadlineAt,null);assert.equal(next.priorOrUnscopedReceipts,1);
 assert.ok(next.teams.every(t=>t.state==="missing"));
 assert.equal((await readCompletionState(db,leagueId,matchId)).latestRevision,1);
 const evaluation=await evaluateStoredMatchSubmissions(db,{...args,persist:false});
 assert.ok(evaluation.verification.findings.some(x=>x.code==="submission_prior_schedule"));
 assert.deepEqual(evaluation.reconciliation.creditedSubmissionIds,[]);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("submission notices require distinct confirmation or completion, recheck missing receipts, and deduplicate stages",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,seed}=f,args=await prepareScheduled(f);
 const now=Math.floor(Date.now()/1000),sent=[];
 const run=(time=now,env={})=>processSubmissionNotices(env,db,leagueId,{now:time,send:async p=>{sent.push(p);return {posted:true};}});
 const vote=(team,actor,response="played")=>sql.prepare("INSERT INTO match_play_confirmations(league_id,match_id,schedule_version,team_key,actor_tmid_number,response,responded_at) VALUES(?,?,1,?,?,?,?) ON CONFLICT(league_id,match_id,schedule_version,team_key) DO UPDATE SET actor_tmid_number=excluded.actor_tmid_number,response=excluded.response").run(leagueId,matchId,team,actor,response,now);
 const home=seed.players[0],away=seed.players[2];
 assert.equal((await run()).queued,0);
 vote(home.team,home.tmid);vote(away.team,home.tmid);
 assert.equal((await run()).queued,0);
 vote(away.team,away.tmid);
 assert.equal((await run(now,{ZENITH_COMPETITION_ENVIRONMENT:"testing"})).queued,0);
 assert.equal((await run()).sent,2);
 assert.ok(sent.every(x=>x.kind==="request"&&x.deadlineAt===null));
 assert.equal((await run()).sent,0);
 await recordStaffMatchCompletion(db,{...args,completedAt:now-10,expectedRevision:0,expectedScheduleVersion:1,reason:"Verified",now});
 const receipt=await createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId:home.discordId,franchiseKey:home.team,filename:"pending.json",source:"recorder",retryKey:crypto.randomUUID()});
 assert.equal(receipt.ok,true);
 assert.equal((await run(now+290)).queued,0);
 assert.equal((await run(now+291)).sent,1);
 assert.equal(sent.at(-1).teamKey,away.team);assert.equal(sent.at(-1).kind,"overdue");
 assert.equal((await run(now+292)).queued,0);
 assert.equal(sql.prepare("SELECT count(*) n FROM match_submission_notices").get().n,3);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
test("notice retry skips superseded schedule, dispute or newly received evidence",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,seed}=f,args=await prepareScheduled(f);
 const now=Math.floor(Date.now()/1000);
 await recordStaffMatchCompletion(db,{...args,completedAt:now-10,expectedRevision:0,expectedScheduleVersion:1,reason:"Verified",now});
 const first=await processSubmissionNotices({},db,leagueId,{now,send:async()=>({posted:false})});
 assert.equal(first.retried,2);
 const home=seed.players[0];
 await createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId:home.discordId,franchiseKey:home.team,filename:"pending.json",source:"recorder",retryKey:crypto.randomUUID()});
 let sent=0;
 const next=await processSubmissionNotices({},db,leagueId,{now:now+30,send:async()=>{sent++;return {posted:false};}});
 assert.equal(next.skipped,1);assert.equal(next.retried,1);assert.equal(sent,1);
 sql.prepare("UPDATE matches SET schedule_version=2,scheduled_start_at=? WHERE league_id=? AND match_id=?").run(now,leagueId,matchId);
 const last=await processSubmissionNotices({},db,leagueId,{now:now+100,send:async()=>{throw Error("must not send");}});
 assert.equal(last.skipped,1);assert.equal(last.queued,0);
 assert.ok(sql.prepare("SELECT state FROM match_submission_notices").all().every(r=>r.state==="skipped"));
 sql.close();
});
test("negative confirmation suppresses missing-recording notices even after staff completion",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,seed}=f,args=await prepareScheduled(f);
 const now=Math.floor(Date.now()/1000);
 await recordStaffMatchCompletion(db,{...args,completedAt:now-10,expectedRevision:0,expectedScheduleVersion:1,reason:"Verified",now});
 sql.prepare("INSERT INTO match_play_confirmations(league_id,match_id,schedule_version,team_key,actor_tmid_number,response,responded_at) VALUES(?,?,1,?,?,'not_played',?)").run(leagueId,matchId,seed.players[0].team,seed.players[0].tmid,now);
 assert.equal((await processSubmissionNotices({},db,leagueId,{now,send:async()=>{throw Error("must not send");}})).queued,0);
 sql.close();
});

test("staff case actions are revision-bound, preserve verdict, and reopen after new evidence",async()=>{
 const f=await fixture(),{sql,db,bucket,submit,leagueId,matchId}=f,args=await prepareScheduled(f);
 const home=await submit(0);await submit(2);
 const evaluate=()=>evaluateStoredMatchSubmissions(db,{...args,persist:true});
 const key=sql.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id=?").get(home).raw_object_key;
 const raw=new Uint8Array((await bucket.get(key)).body);raw[0]^=1;
 const bad=await evaluate();assert.equal(bad.status,"blocked");assert.ok(bad.case.staffInboxItemId);
 const state=()=>readVerificationStaffCase(db,leagueId,matchId);
 const action=async(action,overrides={})=>{const c=await state();return actOnVerificationCase(db,{...args,input:{confirm:true,action,note:"Reviewed evidence",expectedRevision:c.revision,expectedInputRevision:c.input_revision,expectedActionId:c.latestActionId,...overrides}});};
 await assert.rejects(action("resolve"),/verification_case_not_owned/);
 await action("claim");await assert.rejects(action("waiting",{expectedActionId:0}),/verification_staff_case_changed/);
 await action("waiting");await action("escalate");await action("resolve");
 assert.equal((await state()).inbox_status,"resolved");assert.equal((await state()).verdict,"blocked");
 await assert.rejects(publishVerifiedMatch(db,{...args,expectedRevision:bad.case.revision}),/passing_verification_case_required/);
 raw[0]^=1;
 const pass=await evaluate();assert.equal(pass.status,"pass");assert.equal((await state()).inbox_status,"open");
 assert.equal((await state()).history[0].action,"evidence_reopened");
 await assert.rejects(publishVerifiedMatch(db,{...args,expectedRevision:pass.case.revision}),/verification_requires_staff_resolution/);
 await action("claim");await action("resolve");
 assert.equal((await evaluate()).case.revision,pass.case.revision);
 const result=await publishVerifiedMatch(db,{...args,expectedRevision:pass.case.revision});
 assert.equal(result.status,"published");
 assert.throws(()=>sql.prepare("UPDATE match_verification_staff_actions SET note='rewrite'").run(),/verification_staff_action_immutable/);
 assert.throws(()=>sql.prepare("DELETE FROM match_verification_history").run(),/verification_history_immutable/);
 const original=sql.prepare("SELECT * FROM match_publications WHERE match_id=?").get(matchId);
 const away=await submit(3);
 const key2=sql.prepare("SELECT raw_object_key FROM match_replay_submissions WHERE submission_id=?").get(away).raw_object_key;
 new Uint8Array((await bucket.get(key2)).body)[0]^=1;
 await evaluate();const late=await state();
 assert.equal(late.inbox_status,"open");assert.equal(late.publication_id,result.publicationId);
 const findings=JSON.parse(sql.prepare("SELECT findings_json FROM match_verification_cases WHERE match_id=?").get(matchId).findings_json);
 assert.ok(findings.some(f=>f.code==="post_publication_review_required"));
 assert.deepEqual(sql.prepare("SELECT * FROM match_publications WHERE match_id=?").get(matchId),original);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("automatic policy requires explicit enablement, reviewed parser, current completion and clean independent evidence",()=>{
 const match={status:"scheduled",season_status:"active",schedule_version:1,scheduled_start_at:100,home_team_key:"h",away_team_key:"a",verification_input_revision:5};
 const snapshot={version:"1",resolution:{locked:true,unresolved:[]},match:{scheduleVersion:1,scheduledStartAt:100,skillDivision:"ML"},expectedRoom:{serverLogin:"room",status:"ready"},rules:{strictParticipantIdentity:true,formatKnown:true,enforceEligibility:true,enforceUsage:true,enforceSkillDivisions:true,playerEligibilityKnown:true,usageKnown:true}};
 const current={status:"pass",config_version:"1",input_revision:5,staff_inbox_item_id:null};
 const fresh={status:"pass",inputRevision:5,primarySubmissionId:"home",reconciliation:{creditedSubmissionIds:["home","away"]}};
 const completion={schedule_version:1,completed_at:200,window_seconds:300};
 const confirmations=[{team_key:"h",response:"played",actor_tmid_number:1},{team_key:"a",response:"played",actor_tmid_number:2}];
 const receipts=[{submission_id:"home",credited_franchise_key:"h",submitting_tmid_number:1},{submission_id:"away",credited_franchise_key:"a",submitting_tmid_number:2}].map(r=>({...r,receipt_schedule_version:1,status:"parsed",raw_archived_at:250,raw_object_key:"raw",parser_version:"synthetic.accepted.v1"}));
 const context={match,snapshot,current,fresh,completion,confirmations,receipts,now:501,leagueEnabled:true};
 assert.equal(AUTO_ACCEPTED_PARSERS.length,0);
 assert.ok(automaticPublicationBlockers(context).includes("automatic_no_accepted_parser"));
 const approved={...context,acceptedParsers:["synthetic.accepted.v1"]};
 assert.deepEqual(automaticPublicationBlockers(approved),[]);
 assert.ok(automaticPublicationBlockers({...approved,now:500}).includes("automatic_completion_window_open_or_unknown"));
 assert.ok(automaticPublicationBlockers({...approved,leagueEnabled:false}).includes("automatic_league_disabled"));
 assert.ok(automaticPublicationBlockers({...approved,completion:null}).includes("automatic_completion_window_open_or_unknown"));
 assert.ok(automaticPublicationBlockers({...approved,confirmations:[confirmations[0],{...confirmations[1],actor_tmid_number:1}]}).includes("automatic_bilateral_confirmation_missing"));
 assert.ok(automaticPublicationBlockers({...approved,current:{...current,staff_inbox_item_id:"staff"}}).includes("automatic_clean_case_required"));
 assert.ok(automaticPublicationBlockers({...approved,fresh:{...fresh,inputRevision:4}}).includes("automatic_clean_case_required"));
 assert.ok(automaticPublicationBlockers({...approved,receipts:[receipts[0],{...receipts[1],receipt_schedule_version:0}]}).includes("automatic_receipt_scope_or_archive_unconfirmed"));
 const observed=receipts.map(r=>({...r,parser_version:"zenith.recorder-journal.observations.v3"}));
 assert.ok(automaticPublicationBlockers({...approved,acceptedParsers:["zenith.recorder-journal.observations.v3"],receipts:observed}).includes("automatic_parser_not_accepted"));
});
test("automatic publication remains dormant even with switches enabled, and original publication is immutable",async()=>{
 const f=await fixture(),{sql,db,bucket,submit,leagueId,matchId}=f,args=await prepareScheduled(f);
 await submit(0);await submit(2);
 const pass=await evaluateStoredMatchSubmissions(db,{...args,persist:true});assert.equal(pass.status,"pass");
 const env={ZENITH_AUTO_PUBLICATION_ENABLED:"true"};
 sql.prepare("INSERT INTO league_settings(league_id,setting_key,setting_json,updated_at) VALUES(?,'verification.auto_publish','true',1) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json='true'").run(leagueId);
 assert.equal((await attemptAutomaticMatchPublication({},db,args)).reason,"automatic_deployment_disabled");
 assert.equal((await attemptAutomaticMatchPublication({...env,ZENITH_COMPETITION_ENVIRONMENT:"testing"},db,args)).reason,"automatic_deployment_disabled");
 assert.equal((await attemptAutomaticMatchPublication(env,db,args)).reason,"automatic_no_accepted_parser");
 assert.deepEqual(await processAutomaticMatchPublications(env,db,bucket,leagueId),{checked:0,published:0,blocked:0,failed:0});
 const c=sql.prepare("SELECT * FROM match_verification_cases WHERE match_id=?").get(matchId);
 assert.throws(()=>sql.prepare("INSERT INTO match_publications(publication_id,league_id,match_id,verification_case_id,verification_revision,config_version,result_json,published_at,publication_method,input_revision,verifier_status,execution_mode) VALUES('automatic-test',?,?,?,?,?,'{}',?,'normal',?,'pass','automatic')").run(leagueId,matchId,c.case_id,c.revision,c.config_version,Math.floor(Date.now()/1000),c.input_revision),/automatic_publication_conditions_changed|automatic_publication_attempt_missing/);
 assert.equal(sql.prepare("SELECT count(*) n FROM match_publications").get().n,0);
 const manual=await publishVerifiedMatch(db,{...args,expectedRevision:pass.case.revision});
 assert.equal(manual.executionMode,"staff");
 assert.equal(sql.prepare("SELECT execution_mode FROM match_publications").get().execution_mode,"staff");
 assert.throws(()=>sql.prepare("UPDATE match_publications SET result_json='rewrite'").run(),/publication_immutable/);
 assert.throws(()=>sql.prepare("DELETE FROM match_publications").run(),/publication_immutable/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("automatic scheduler claims are bounded, revision-aware, recover expired leases and retain terminal history",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId}=f,args=await prepareScheduled(f);
 const now=Math.floor(Date.now()/1000);
 await recordStaffMatchCompletion(db,{...args,completedAt:now-10,expectedRevision:0,expectedScheduleVersion:1,reason:"Verified",now});
 const claim=time=>claimAutomaticPublicationAttempts(db,leagueId,{now:time,limit:1});
 assert.deepEqual(await claim(now+290),[]);
 const [first]=await claim(now+291);assert.equal(first.matchId,matchId);
 assert.deepEqual(await claim(now+292),[]);
 assert.equal(await finishAutomaticPublicationAttempt(db,first,{state:"blocked",reasons:["automatic_clean_case_required"],now:now+292}),true);
 assert.equal(await finishAutomaticPublicationAttempt(db,first,{state:"failed",now:now+293}),false);
 assert.deepEqual(await claim(now+293),[]);
 assert.throws(()=>sql.prepare("UPDATE match_automatic_publication_attempts SET reason_json='[]' WHERE attempt_id=?").run(first.attemptId),/automatic_attempt_immutable/);
 await recordStaffMatchCompletion(db,{...args,completedAt:now-11,expectedRevision:1,expectedScheduleVersion:1,reason:"Correction",now});
 const [second]=await claim(now+294);assert.notEqual(second.inputRevision,first.inputRevision);
 assert.deepEqual(await claim(now+1193),[]);
 assert.deepEqual(await claim(now+1194),[]);
 assert.equal(await finishAutomaticPublicationAttempt(db,second,{state:"published",now:now+1195}),false);
 const [third]=await claim(now+1314);assert.ok(third);
 assert.equal(await finishAutomaticPublicationAttempt(db,third,{state:"failed",reasons:["automatic_execution_failed"],now:now+1315}),true);
 const rows=sql.prepare("SELECT state FROM match_automatic_publication_attempts ORDER BY started_at").all();
 assert.deepEqual(rows.map(x=>x.state),["blocked","interrupted","failed"]);
 assert.throws(()=>sql.prepare("DELETE FROM match_automatic_publication_attempts").run(),/automatic_attempt_immutable/);
 assert.equal(sql.prepare("SELECT count(*) n FROM match_publications").get().n,0);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("official feed freezes source scope, uses exact snapshot and checks publication bytes",async()=>{
 const f=await fixture(),{sql,db,bucket,leagueId,matchId,seed,submit}=f,args=await prepareScheduled(f);
 await submit(0);await submit(2);
 const list=(options={})=>listCompetitionEvents(db,{leagueId,...options});
 assert.equal((await list()).events.length,0);
 const pass=await evaluateStoredMatchSubmissions(db,{...args,persist:true});
 assert.equal((await list()).events.length,0);
 const publication=await publishVerifiedMatch(db,{...args,expectedRevision:pass.case.revision});
 const first=await list({limit:1});assert.equal(first.events.length,1);
 const event=first.events[0];assert.equal(event.sourceId,publication.publicationId);
 assert.equal(event.scope.scheduleVersion,1);assert.equal(event.scope.seasonId,seed.seasonId);
 const read=()=>readCompetitionEvent(db,bucket,{leagueId,eventId:event.eventId});
 const input=await read();
 assert.equal(input.sourceKind,"publication");assert.equal(input.snapshot.version,"1");
 assert.equal(input.result.parserVersion,"zenith.match-export.v2");
 assert.equal(input.result.maps[0].mapIndex,0);
 assert.ok(Array.isArray(input.result.maps[0].finalPodium));
 assert.equal(input.result.maps[0].rounds.length,1);
 assert.ok(input.issues.includes("snapshot_historical_scope_incomplete"));
 assert.throws(()=>sql.prepare("UPDATE league_competition_events SET round_key='rewrite'").run(),/competition_event_immutable/);
 assert.throws(()=>sql.prepare("DELETE FROM league_competition_events").run(),/competition_event_immutable/);
 const newer={...input.snapshot,rules:{...input.snapshot.rules,mapCount:9}};
 await lockMatchVerificationSnapshot(db,{leagueId,matchId,snapshot:newer,actorTmidNumber:900001});
 sql.prepare("UPDATE matches SET round_key='changed' WHERE league_id=? AND match_id=?").run(leagueId,matchId);
 assert.equal((await read()).scope.roundKey,event.scope.roundKey);
 assert.equal((await read()).snapshot.version,"1");
 await assert.rejects(readCompetitionEvent(db,bucket,{leagueId:"other",eventId:event.eventId}),/competition_event_not_found/);
 const row=sql.prepare("SELECT result_object_key FROM match_publications WHERE publication_id=?").get(publication.publicationId);
 const bytes=new Uint8Array((await bucket.get(row.result_object_key)).body);bytes[0]^=1;
 await assert.rejects(read(),/derived_object_corrupt/);bytes[0]^=1;
 assert.equal((await list()).events.length,1);
 const now=Math.floor(Date.now()/1000),ncpMatch="ncp-feed-test",caseId="ncp-feed-case";
 sql.prepare("INSERT INTO matches(league_id,match_id,season_id,stage,round_key,division,home_team_key,away_team_key,status,scheduled_start_at,schedule_version,created_at,updated_at) SELECT league_id,?,season_id,stage,'week-2',division,home_team_key,away_team_key,'scheduled',?,1,?,? FROM matches WHERE league_id=? AND match_id=?").run(ncpMatch,now-60,now,now,leagueId,matchId);
 const home=seed.players[0],away=seed.players[2];
 sql.prepare("INSERT INTO match_ncp_cases(case_id,league_id,match_id,schedule_version,penalized_team_key,initiating_team_key,initiated_by_tmid_number,reason,status,created_at) VALUES(?,?,?,1,?,?,?,'Synthetic bilateral decision','pending',?)").run(caseId,leagueId,ncpMatch,away.team,home.team,home.tmid,now);
 assert.equal((await list()).events.length,1);
 for(const player of [home,away])sql.prepare("INSERT INTO match_ncp_votes(case_id,league_id,team_key,actor_tmid_number,response,responded_at) VALUES(?,?,?,?,'accepted',?)").run(caseId,leagueId,player.team,player.tmid,now);
 sql.prepare("UPDATE match_ncp_cases SET status='processed',resolved_at=? WHERE case_id=?").run(now,caseId);
 sql.prepare("INSERT INTO match_outcome_events(league_id,match_id,outcome_type,source_id,penalized_team_key,created_at) VALUES(?,?,'ncp',?,?,?)").run(leagueId,ncpMatch,caseId,away.team,now);
 assert.equal((await list({throughEventId:first.throughEventId,afterEventId:first.nextAfterEventId})).events.length,0);
 const all=await list({limit:1});assert.equal(all.hasMore,true);
 const page2=await list({throughEventId:all.throughEventId,afterEventId:all.nextAfterEventId,limit:1});
 assert.equal(page2.events.length,1);assert.equal(page2.hasMore,false);
 const ncp=await readCompetitionEvent(db,bucket,{leagueId,eventId:page2.events[0].eventId});
 assert.equal(ncp.sourceKind,"ncp");assert.deepEqual(ncp.issues,[]);assert.equal(ncp.source.penalizedTeamKey,away.team);
 assert.equal(ncp.result,null);assert.equal(ncp.snapshot,null);assert.equal(ncp.source.votes.length,2);
 assert.throws(()=>sql.prepare("UPDATE match_outcome_events SET penalized_team_key=? WHERE match_id=?").run(home.team,ncpMatch),/official_ncp_immutable/);
 assert.throws(()=>sql.prepare("UPDATE match_ncp_votes SET response='rejected' WHERE case_id=?").run(caseId),/official_ncp_immutable/);
 assert.throws(()=>sql.prepare("UPDATE match_ncp_cases SET reason='rewrite' WHERE case_id=?").run(caseId),/official_ncp_immutable/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
test("event-feed migration indexes earlier official sources without inventing historical fixture scope",async()=>{
 const f=await fixture(),{sql,db,bucket,leagueId,matchId,submit}=f,args=await prepareScheduled(f);
 // Exercise the feed backfill on a populated database without the feed, while
 // retaining tables required by the current publication implementation.
 sql.exec("DROP TRIGGER league_competition_publication_event; DROP TRIGGER league_competition_ncp_event; DROP TABLE league_competition_events;");
 await submit(0);await submit(2);
 const pass=await evaluateStoredMatchSubmissions(db,{...args,persist:true});
 const publication=await publishVerifiedMatch(db,{...args,expectedRevision:pass.case.revision});
 sql.exec(readFileSync(new URL("../backend/api/migrations/0041_league_competition_events.sql",import.meta.url),"utf8"));
 const page=await listCompetitionEvents(db,{leagueId});
 assert.equal(page.events.length,1);assert.equal(page.events[0].sourceId,publication.publicationId);
 assert.equal(page.events[0].scope.origin,"legacy_unscoped");assert.equal(page.events[0].scope.seasonId,null);
 const input=await readCompetitionEvent(db,bucket,{leagueId,eventId:page.events[0].eventId});
 assert.ok(input.issues.includes("historical_fixture_scope_unknown"));
 assert.equal(input.result.matchId,matchId);assert.equal(input.snapshot.version,"1");
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("season policy rejects non-Zenith formats and undefined downstream rules",()=>{
 const basic={format:"2v2",rosterSize:3,divisions:["ML","CL"]};
 const p=normalizeCompetitionPolicy(basic);
 assert.equal(p.teamSize,2);assert.deepEqual(p.divisions,["CL","ML"]);assert.equal(p.scoring,null);assert.equal(p.usage,null);
 assert.throws(()=>normalizeCompetitionPolicy({...basic,format:"3v3"}),/invalid_competition_structure/);
 assert.throws(()=>normalizeCompetitionPolicy({...basic,rosterSize:4}),/invalid_competition_structure/);
 assert.throws(()=>normalizeCompetitionPolicy({...basic,divisions:["2v2"]}),/invalid_competition_structure/);
 assert.throws(()=>normalizeCompetitionPolicy({...basic,usage:{cap:10}}),/competition_rule_contract_not_defined/);
});
test("division rosters and policies resolve by scheduled time and invalidate stale verification without importing other divisions",async()=>{
 const f=await fixture(),{sql,db,leagueId,matchId,seed}=f,args=await prepareScheduled(f);
 const now=Math.floor(Date.now()/1000),start=now-60,effective=now-120;
 sql.prepare("UPDATE matches SET division='ML' WHERE league_id=? AND match_id=?").run(leagueId,matchId);
 const extra=[];
 for(let i=0;i<4;i++){
  const tmid=900005+i,team=i%2?"sandbox-away":"sandbox-home",id="division-extra-"+tmid;
  sql.prepare("INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run(leagueId,tmid,"9900000000000000"+tmid,"Extra "+tmid,"Extra "+tmid,"https://trackmania.io/#/player/"+id,id,seed.players[0].discordId,now,now);
  sql.prepare("INSERT INTO season_roster_memberships(membership_id,league_id,season_id,franchise_key,tmid_number,role_key,status,joined_at,assigned_by_tmid_number,created_at,updated_at) VALUES(?,?,?,?,?,'player','active',?,?,?,?)").run(id,leagueId,seed.seasonId,team,tmid,now-1000,900001,now,now);
  extra.push(id);
 }
 const generation=()=>sql.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").get(leagueId).n;
 const writeArgs={leagueId,seasonId:seed.seasonId,actorTmidNumber:900001};
 const policy={format:"2v2",rosterSize:3,divisions:["ML","CL"],scoring:{mode:"Cup",mapCount:1,cup:{finalistThreshold:120,pointsDistribution:[10,6,4,3],finishTimeout:20,winnersRequired:1}},verification:{enforceEligibility:false,enforceUsage:false}};
 const policyWrite=(value,at=effective,rev=0,overrides={})=>recordSeasonCompetitionPolicy(db,{...writeArgs,input:{confirm:true,attestHistorical:true,expectedRevision:rev,expectedGeneration:generation(),effectiveAt:at,reason:"Synthetic reviewed policy",policy:value,...overrides}},{now});
 const groups=[{division:"ML",franchiseKey:"sandbox-home",membershipIds:["sandbox-roster-900001","sandbox-roster-900002",extra[0]]},{division:"ML",franchiseKey:"sandbox-away",membershipIds:["sandbox-roster-900003","sandbox-roster-900004",extra[1]]},{division:"CL",franchiseKey:"sandbox-home",membershipIds:[extra[2]]},{division:"CL",franchiseKey:"sandbox-away",membershipIds:[extra[3]]}];
 const rosterWrite=(value,at=effective,rev=0,policyRevision=1,overrides={})=>recordSeasonDivisionRoster(db,{...writeArgs,input:{confirm:true,attestHistorical:true,expectedRevision:rev,expectedGeneration:generation(),effectiveAt:at,expectedPolicyRevision:policyRevision,reason:"Synthetic reviewed roster",groups:value,...overrides}},{now});
 const match=()=>sql.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").get(leagueId,matchId);
 const context=()=>resolveSeasonCompetitionContext(db,leagueId,match());
 assert.ok((await context()).issues.includes("season_competition_policy_missing"));
 await assert.rejects(policyWrite(policy,effective,0,{attestHistorical:false}),/competition_historical_attestation_required/);
 await policyWrite(policy);
 assert.ok((await context()).issues.includes("season_division_roster_missing"));
 await assert.rejects(rosterWrite([{...groups[0],membershipIds:[...groups[0].membershipIds,extra[2]]}]),/invalid_division_roster_group/);
 await assert.rejects(rosterWrite([{...groups[0],membershipIds:[...groups[0].membershipIds.slice(0,2),extra[1]]}]),/division_roster_membership_mismatch/);
 await assert.rejects(rosterWrite([groups[0],{...groups[0],division:"CL"}]),/duplicate_division_roster_player/);
 await rosterWrite(groups);
 const c=await context();assert.deepEqual(c.issues,[]);assert.equal(c.players.length,6);
 assert.equal(c.players.filter(p=>p.franchise_key==="sandbox-home").length,3);
 assert.ok(c.players.every(p=>p.division==="ML"));
 assert.ok(!c.players.some(p=>p.tmid_number===900007||p.tmid_number===900008));
 sql.prepare("INSERT INTO league_maps(league_id,map_id,map_uid,name,created_by_tmid_number,created_at,updated_at) VALUES(?,'map','school','School',900001,1,1)").run(leagueId);
 sql.prepare("INSERT INTO season_maps(league_id,season_id,map_id,round_key,assigned_by_tmid_number,assigned_at,updated_at) VALUES(?,?,'map','week-1',900001,1,1)").run(leagueId,seed.seasonId);
 const preview=()=>previewVerificationSnapshot(db,args);
 const p=await preview();assert.equal(p.ready,true,JSON.stringify(p.blockers));
 assert.equal(p.candidate.players.length,6);assert.equal(p.candidate.match.format,"2v2");assert.equal(p.candidate.match.skillDivision,"ML");assert.equal(p.candidate.rules.expectedParticipants,4);
 assert.ok(p.candidate.players.every(p=>p.eligible===null&&p.usageAllowed===null));
 assert.deepEqual(p.candidate.resolution.competitionContext,{policyRevision:1,rosterRevision:1});
 await confirmVerificationSnapshot(db,{...args,input:{confirm:true,attestHistorical:true,reason:"Reviewed",expectedVersion:p.expectedVersion,previewHash:p.previewHash}});
 const at=now+100;
 await assert.rejects(policyWrite(policy,now-1,1),/competition_history_requires_correction/);
 await policyWrite({...policy,scoring:{...policy.scoring,mapCount:3}},at,1);
 assert.equal((await context()).policy.revision,1);
 const future=()=>resolveSeasonCompetitionContext(db,leagueId,{...match(),scheduled_start_at:at});
 assert.ok((await future()).issues.includes("division_roster_policy_stale"));
 const changed=groups.map(g=>g.franchiseKey==="sandbox-home"&&g.division==="ML"?{...g,membershipIds:["sandbox-roster-900001","sandbox-roster-900002",extra[2]]}:g.franchiseKey==="sandbox-home"&&g.division==="CL"?{...g,membershipIds:[extra[0]]}:g);
 await rosterWrite(changed,at,1,2);
 assert.deepEqual((await future()).issues,[]);assert.ok((await future()).players.some(p=>p.tmid_number===900007));
 assert.ok((await context()).players.some(p=>p.tmid_number===900005));
 assert.equal((await context()).roster.revision,1);
 assert.ok(!(await evaluateStoredMatchSubmissions(db,{...args,persist:false})).verification.findings.some(f=>f.code==="season_competition_snapshot_stale"));
 sql.prepare("UPDATE matches SET schedule_version=2,scheduled_start_at=? WHERE league_id=? AND match_id=?").run(at,leagueId,matchId);
 assert.ok((await evaluateStoredMatchSubmissions(db,{...args,persist:false})).verification.findings.some(f=>f.code==="season_competition_snapshot_stale"));
 assert.throws(()=>sql.prepare("UPDATE season_competition_policies SET reason='rewrite'").run(),/competition_policy_immutable/);
 assert.throws(()=>sql.prepare("DELETE FROM season_division_rosters").run(),/division_roster_immutable/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});

test("reusable slot identifiers preserve vacancies and replacement identity without allocating new slots",()=>{
 const policy=normalizeCompetitionPolicy({format:"2v2",rosterSize:3,divisions:["ML"],slotInheritance:{usage:"inherit_slot",eligibility:"recalculate"}});
 const identities=[1,2,3,4].map(n=>({membership_id:"member-"+n,tmid_number:n,franchise_key:"home",role_key:"player",tm_account_id:"account-"+n,tm_name:"Player "+n}));
 const roster=slots=>normalizeDivisionRoster([{division:"ML",franchiseKey:"home",slots}],policy,identities,["home"]);
 const first=roster([{slotKey:"A",membershipId:"member-1"},{slotKey:"B",membershipId:"member-2"},{slotKey:"C",membershipId:"member-3"}]);
 const vacant=roster([{slotKey:"A",membershipId:null},{slotKey:"B",membershipId:"member-2"},{slotKey:"C",membershipId:"member-3"}]);
 const next=roster([{slotKey:"A",membershipId:"member-4"},{slotKey:"B",membershipId:"member-2"},{slotKey:"C",membershipId:"member-3"}]);
 assert.deepEqual(first.groups[0].slots.map(s=>s.slotKey),next.groups[0].slots.map(s=>s.slotKey));
 assert.equal(vacant.groups[0].slots[0].membershipId,null);assert.equal(vacant.groups[0].players.length,2);
 assert.equal(first.groups[0].players.find(p=>p.slotKey==="A").tmidNumber,1);
 assert.equal(next.groups[0].players.find(p=>p.slotKey==="A").tmidNumber,4);
 assert.throws(()=>roster([{slotKey:"A",membershipId:"member-1"},{slotKey:"A",membershipId:"member-2"}]),/invalid_roster_slot/);
 assert.throws(()=>roster([{slotKey:"A",membershipId:"member-1"},{slotKey:"B",membershipId:"member-1"}]),/duplicate_division_roster_player/);
 assert.throws(()=>roster(["A","B","C","D"].map(slotKey=>({slotKey,membershipId:null}))),/invalid_division_roster_group/);
 const old=normalizeDivisionRoster([{division:"ML",franchiseKey:"home",membershipIds:["member-1"]}],policy,identities,["home"]);
 assert.equal(old.groups[0].players[0].slotKey,null);
 assert.equal(old.groups[0].slots,null);
});
test("admin inheritance choices are independent, validated and frozen in season policies",async()=>{
 const f=await fixture(),{sql,db,leagueId,seed}=f;await prepareScheduled(f);
 const now=Math.floor(Date.now()/1000);
 const usage="competition.slot_usage_inheritance",eligibility="competition.slot_eligibility_inheritance";
 const set=(key,value)=>upsertLeagueSetting(new Request("https://example.invalid",{method:"POST",body:JSON.stringify({value})}),db,leagueId,900001,key);
 const settings=await getLeagueSettings(db,leagueId);
 assert.equal(settings[usage],"unconfigured");assert.equal(settings[eligibility],"unconfigured");
 assert.equal((await set(usage,"inherit_slot")).status,200);
 assert.equal((await set(eligibility,"recalculate")).status,200);
 assert.equal((await set(usage,"recalculate")).status,400);
 assert.equal((await set(eligibility,true)).status,400);
 const generation=()=>sql.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").get(leagueId).n;
 const write=(revision,at)=>recordSeasonCompetitionPolicy(db,{leagueId,seasonId:seed.seasonId,actorTmidNumber:900001,input:{confirm:true,expectedRevision:revision,expectedGeneration:generation(),effectiveAt:at,reason:"Reviewed rules",policy:{format:"2v2",rosterSize:3,divisions:["ML"]}}},{now});
 const first=await write(0,now+10);
 assert.deepEqual(first.policy.slotInheritance,{usage:"inherit_slot",eligibility:"recalculate"});
 assert.equal((await set(usage,"fresh")).status,200);assert.equal((await set(eligibility,"inherit_slot")).status,200);
 const second=await write(1,now+20);
 assert.deepEqual(second.policy.slotInheritance,{usage:"fresh",eligibility:"inherit_slot"});
 assert.deepEqual(JSON.parse(sql.prepare("SELECT policy_json FROM season_competition_policies WHERE revision=1").get().policy_json).slotInheritance,first.policy.slotInheritance);
 assert.throws(()=>normalizeCompetitionPolicy({format:"2v2",rosterSize:3,divisions:["ML"],slotInheritance:{usage:"invalid"}}),/invalid_slot_inheritance/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
