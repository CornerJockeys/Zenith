import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {easternMidnight,normalizeCalendar} from "../backend/api/src/scheduling/season-structure.js";
import {generateFixtures,validateFixturePlan} from "../backend/api/src/scheduling/generator.js";
import {getSeasonCalendar,saveSeasonCalendar,previewFixturePlan,publishFixturePlan,validateManualRegularFixture} from "../backend/api/src/scheduling/calendar-service.js";
import {handleSandboxRecorder} from "../backend/api/src/testing/recorder-auth.js";
import {seedSandboxFixtures} from "../backend/api/src/testing/fixtures.js";
const week=(key,startDate,endDate,kind="regular")=>({key,startDate,endDate,kind});
function config(){
 return {weeks:[week("week-1","2027-03-07","2027-03-14"),week("week-2","2027-03-14","2027-03-21"),week("break-1","2027-03-21","2027-03-28","break"),week("week-3","2027-03-28","2027-04-04")],divisions:[{
 key:"3v3",teams:[{key:"sandbox-home",conference:"hot"},{key:"sandbox-away",conference:"hot"},{key:"sandbox-third",conference:"cold"},{key:"sandbox-fourth",conference:"cold"}],
 weeklyQuotas:{"week-1":{default:1},"week-2":{default:1},"week-3":{default:1}},
 constraints:{sameConference:{min:1,max:1},crossConference:{min:0,max:1},crossConferenceGames:{min:2,max:2},maxByeWeeks:0,minUniqueOpponents:3,rivalries:[{teams:["sandbox-home","sandbox-third"],min:1,max:1}]}
 }]};
}
test("Eastern midnight follows DST and preserves original week/deadline semantics",()=>{
 assert.equal(easternMidnight("2027-03-14"),Date.parse("2027-03-14T05:00:00Z")/1000);
 assert.equal(easternMidnight("2027-03-15"),Date.parse("2027-03-15T04:00:00Z")/1000);
 const n=normalizeCalendar(config());assert.equal(n.weeks[1].endsAt-n.weeks[1].startsAt,167*3600);
 assert.equal(n.weeks[2].kind,"break");assert.equal(n.weeks[1].deadlineAt,n.weeks[1].endsAt);
 assert.throws(()=>easternMidnight("2027-02-30"),/invalid_calendar_date/);
 const bad=config();bad.weeks[1].startDate="2027-03-13";assert.throws(()=>normalizeCalendar(bad),/overlapping_calendar_weeks/);
 const odd=config();odd.divisions[0].weeklyQuotas["week-1"].overrides={"sandbox-home":0};assert.throws(()=>normalizeCalendar(odd),/odd_weekly_quota/);
 const breakQuota=config();breakQuota.divisions[0].weeklyQuotas["break-1"]={default:1};assert.throws(()=>normalizeCalendar(breakQuota),/quota_on_nonregular_week/);
});
test("generator satisfies all quotas, rivalry, conference bounds and balance deterministically",()=>{
 const c=config(),plan=generateFixtures(c,"3v3",42);
 assert.equal(plan.status,"ready");assert.deepEqual(plan,generateFixtures(c,"3v3",42));
 assert.equal(plan.fixtures.length,6);
 assert.equal(validateFixturePlan(c,"3v3",plan.fixtures),true);
 assert.equal(validateFixturePlan(c,"3v3",plan.fixtures.slice(1)),false);
 assert.equal(validateFixturePlan(c,"3v3",[...plan.fixtures,plan.fixtures[0]]),false);
 assert.equal(new Set(plan.fixtures.map(f=>[f.homeTeamKey,f.awayTeamKey].sort().join("|"))).size,6);
 for(const t of plan.diagnostics){assert.equal(t.games,3);assert.equal(t.uniqueOpponents,3);assert.equal(t.crossConferenceGames,2);assert.ok(Math.abs(t.home-t.away)<=1);}
 for(const w of ["week-1","week-2","week-3"])for(const t of c.divisions[0].teams)assert.equal(plan.fixtures.filter(f=>f.roundKey===w&&(f.homeTeamKey===t.key||f.awayTeamKey===t.key)).length,1);
 assert.ok(!plan.fixtures.some(f=>f.roundKey==="break-1"));
 assert.equal(generateFixtures(c,"3v3",42,{nodeLimit:1}).status,"search_limit");
 const impossible=config();impossible.divisions[0].constraints.crossConferenceGames={min:3,max:3};
 assert.equal(generateFixtures(impossible,"3v3",42).status,"infeasible");
 const conflicting=config();conflicting.divisions[0].constraints.rivalries[0].min=2;conflicting.divisions[0].constraints.rivalries[0].max=2;
 assert.equal(generateFixtures(conflicting,"3v3",42).reason,"conflicting_pair_constraints");
});
test("explicit team bye overrides and opponent constraints remain enforced",()=>{
 const c=config(),d=c.divisions[0];
 d.weeklyQuotas["week-3"].overrides={"sandbox-home":0,"sandbox-away":0};
 d.constraints={sameConference:{min:0,max:1},crossConference:{min:0,max:1},crossConferenceGames:{min:0,max:3},maxByeWeeks:1,minUniqueOpponents:1,rivalries:[]};
 const plan=generateFixtures(c,"3v3",123);
 assert.equal(plan.status,"ready");assert.equal(plan.fixtures.length,5);
 for(const t of ["sandbox-home","sandbox-away"])assert.equal(plan.diagnostics.find(x=>x.teamKey===t).byes,1);
 d.constraints.maxByeWeeks=0;assert.throws(()=>normalizeCalendar(c),/too_many_bye_weeks/);
});
async function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON");
 const dir=new URL("../backend/api/migrations/",import.meta.url);
 for(const f of readdirSync(dir).filter(x=>/^\d+_.*\.sql$/.test(x)).sort())sql.exec(readFileSync(new URL(f,dir),"utf8"));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)??null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return {meta:sql.prepare(query).run(...args)};}};}};},async batch(stmts){sql.exec("BEGIN");try{const out=[];for(const s of stmts)out.push(await s.run());sql.exec("COMMIT");return out;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 await seedSandboxFixtures({ZENITH_COMPETITION_ENVIRONMENT:"testing",OPS_CONTROL_DB:db},"Zenith");
 const add=sql.prepare("INSERT INTO franchises(league_id,franchise_key,display_name,status,created_by_tmid_number,created_at,updated_at) VALUES('Zenith',?,?,'active',900001,1,1)");
 add.run("sandbox-third","Third");add.run("sandbox-fourth","Fourth");
 return {db,sql};
}
test("admin calendar revision and fixture preview/publish preserve identities; retry is idempotent",async()=>{
 const {db,sql}=await fixture(),league="Zenith",season="sandbox-weekend",actor=900001;
 assert.equal((await getSeasonCalendar(db,league,season)).revision,0);
 const c=config();await saveSeasonCalendar(db,league,season,actor,{expectedRevision:0,confirm:true,config:c});
 await assert.rejects(saveSeasonCalendar(db,league,season,actor,{expectedRevision:0,confirm:true,config:c}),/calendar_revision_conflict/);
 const request={division:"3v3",seed:42,expectedRevision:1};
 const preview=await previewFixturePlan(db,league,season,request);
 assert.equal(preview.publishable,true);assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,1);
 await saveSeasonCalendar(db,league,season,actor,{expectedRevision:1,confirm:true,config:c});
 await assert.rejects(publishFixturePlan(db,league,season,actor,{...request,confirm:true,planHash:preview.planHash}),/calendar_revision_conflict/);
 request.expectedRevision=2;
 const fresh=await previewFixturePlan(db,league,season,request);
 await assert.rejects(publishFixturePlan(db,league,season,actor,{...request,confirm:true,planHash:"0".repeat(64)}),/fixture_plan_changed/);
 const input={...request,confirm:true,planHash:fresh.planHash};
 const published=await publishFixturePlan(db,league,season,actor,input);
 assert.equal(published.fixtures.length,6);assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,7);
 assert.deepEqual(await publishFixturePlan(db,league,season,actor,input),published);
 await assert.rejects(publishFixturePlan(db,league,season,actor,{...input,seed:9}),/already_published/);
 const f=published.fixtures[0];sql.prepare("UPDATE matches SET scheduled_start_at=?,status='scheduled',schedule_version=1 WHERE match_id=?").run(Date.parse("2027-05-01T00:00:00Z")/1000,f.matchId);
 assert.equal(sql.prepare("SELECT round_key FROM matches WHERE match_id=?").get(f.matchId).round_key,f.roundKey);
 assert.throws(()=>sql.prepare("UPDATE matches SET round_key='other' WHERE match_id=?").run(f.matchId),/generated_fixture_identity_locked/);
 await assert.rejects(saveSeasonCalendar(db,league,season,actor,{expectedRevision:2,confirm:true,config:c}),/calendar_published/);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
test("existing manual fixtures block generation in their division and sandbox routes require operator",async()=>{
 const {db,sql}=await fixture(),c=config();c.divisions[0].key="2v2";
 const raw={ZENITH_COMPETITION_ENVIRONMENT:"testing",TEST_CONTROL_DB:db,TEST_RECORDINGS_BUCKET:{},TEST_RECORDER_ENABLED:"true",TEST_RECORDER_SIGNING_SECRET:"a".repeat(64),TEST_RECORDER_OPERATOR_TOKEN:"b".repeat(64)};
 const call=(suffix,input,authorized=true)=>{const url=new URL("https://test.invalid/v1/sandbox/seasons/sandbox-weekend/"+suffix);return handleSandboxRecorder(new Request(url,{method:"POST",headers:{Authorization:"Bearer "+(authorized?"b":"a").repeat(64),"Content-Type":"application/json"},body:JSON.stringify(input)}),url,raw,"Zenith");};
 assert.equal((await call("calendar",{expectedRevision:0,confirm:true,config:c},false)).status,401);
 assert.equal((await call("calendar",{expectedRevision:0,confirm:true,config:c})).status,201);
 const request={division:"2v2",seed:42,expectedRevision:1};
 const preview=await (await call("fixtures/preview",request)).json();
 assert.equal(preview.publishable,false);assert.equal(preview.blockedBy,"existing_regular_fixtures");
 assert.equal((await call("fixtures/publish",{...request,confirm:true,planHash:preview.planHash})).status,409);
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,1);sql.close();
});

test("manual fixture validation rejects break, bye, wrong division and generated scope",async()=>{
 const {db,sql}=await fixture(),league="Zenith",seasonId="sandbox-weekend",c=config();
 const d=c.divisions[0];
 d.weeklyQuotas["week-3"].overrides={"sandbox-home":0,"sandbox-away":0};
 d.constraints={sameConference:{min:0,max:1},crossConference:{min:0,max:1},crossConferenceGames:{min:0,max:3},maxByeWeeks:1,minUniqueOpponents:1,rivalries:[]};
 const f={seasonId,roundKey:"week-1",division:"3v3",homeTeamKey:"sandbox-home",awayTeamKey:"sandbox-away"};
 await validateManualRegularFixture(db,league,{...f,roundKey:"legacy-week"});
 await saveSeasonCalendar(db,league,seasonId,900001,{expectedRevision:0,confirm:true,config:c});
 await validateManualRegularFixture(db,league,f);
 await assert.rejects(validateManualRegularFixture(db,league,{...f,roundKey:"break-1"}),/manual_fixture_outside_calendar/);
 await assert.rejects(validateManualRegularFixture(db,league,{...f,roundKey:"week-3"}),/manual_fixture_team_not_competing/);
 await assert.rejects(validateManualRegularFixture(db,league,{...f,division:"unknown"}),/manual_fixture_outside_calendar/);
 const req={division:"3v3",seed:7,expectedRevision:1};
 const plan=await previewFixturePlan(db,league,seasonId,req);
 await publishFixturePlan(db,league,seasonId,900001,{...req,confirm:true,planHash:plan.planHash});
 await assert.rejects(validateManualRegularFixture(db,league,f),/published_fixture_scope/);
 sql.close();
});
test("publication rollback leaves no partial fixtures if a team becomes inactive during batch",async()=>{
 const {db,sql}=await fixture(),league="Zenith",season="sandbox-weekend";
 await saveSeasonCalendar(db,league,season,900001,{expectedRevision:0,confirm:true,config:config()});
 const req={division:"3v3",seed:4,expectedRevision:1};
 const plan=await previewFixturePlan(db,league,season,req);
 const batch=db.batch.bind(db);
 db.batch=async stmts=>{sql.prepare("UPDATE franchises SET status='inactive' WHERE franchise_key='sandbox-fourth'").run();return batch(stmts);};
 await assert.rejects(publishFixturePlan(db,league,season,900001,{...req,confirm:true,planHash:plan.planHash}),/inactive_fixture_team/);
 assert.equal(sql.prepare("SELECT count(*) n FROM season_fixture_publications").get().n,0);
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,1);
 sql.close();
});

import {findSchedulingCandidates} from "../backend/api/src/scheduling/candidates.js";
test("availability candidates require each distinct player to cover the full duration",()=>{
 const hour=3600,window=(a,b)=>({startsAt:a*hour,endsAt:b*hour});
 const input={startsAt:0,endsAt:8*hour,durationSeconds:2*hour,stepSeconds:hour,homeRequired:2,awayRequired:2,
 home:[{tmid:1,windows:[window(0,2),window(2,5)]},{tmid:2,windows:[window(1,5)]},{tmid:3,windows:[window(5,7)]}],
 away:[{tmid:4,windows:[window(1,6)]},{tmid:5,windows:[window(2,3),window(4,6)]},{tmid:6,windows:[window(2,5)]},{tmid:7,windows:[]}]};
 const plan=findSchedulingCandidates(input);
 assert.deepEqual(plan.candidates.map(c=>[c.startsAt/hour,c.endsAt/hour]),[[2,4],[3,5]]);
 assert.equal(plan.awayReported,3);
 assert.equal(findSchedulingCandidates({...input,durationSeconds:4*hour}).totalCandidates,0);
 assert.throws(()=>findSchedulingCandidates({...input,away:[...input.away,{tmid:1,windows:[window(0,8)]}]}),/invalid_candidate_player/);
});

import {saveFixtureBackup,listFixtureBackups,loadFixtureBackup,compareFixtureBackups} from "../backend/api/src/scheduling/backups.js";
import {saveFixtureDraft,listFixtureDrafts,previewFixtureDraft,publishFixtureDraft,cancelFixtureDraft} from "../backend/api/src/scheduling/fixture-drafts.js";
test("saved fixture alternatives preserve exact plans, compare and reject stale publication",async()=>{
 const {db,sql}=await fixture(),league="Zenith",season="sandbox-weekend",actor=900001;
 await saveSeasonCalendar(db,league,season,actor,{expectedRevision:0,confirm:true,config:config()});
 const req={expectedRevision:1,division:"3v3",seed:42};
 const plan=await previewFixturePlan(db,league,season,req);
 const input={...req,planHash:plan.planHash,label:"First"};
 const first=await saveFixtureBackup(db,league,season,actor,input);
 assert.deepEqual(await saveFixtureBackup(db,league,season,actor,input),first);
 const other={...req,seed:43};const secondPlan=await previewFixturePlan(db,league,season,other);
 const second=await saveFixtureBackup(db,league,season,actor,{...other,planHash:secondPlan.planHash,label:"Second"});
 assert.equal((await listFixtureBackups(db,league,season)).backups.length,2);
 const restored=await loadFixtureBackup(db,league,season,first.backupId);
 assert.equal(restored.publishable,true);assert.deepEqual(restored.fixtures,plan.fixtures);
 const diff=await compareFixtureBackups(db,league,season,{leftId:first.backupId,rightId:second.backupId});
 assert.equal(diff.unchanged+diff.onlyLeft.length,plan.fixtures.length);
 assert.equal(diff.unchanged+diff.onlyRight.length,secondPlan.fixtures.length);
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,1);
 await saveSeasonCalendar(db,league,season,actor,{expectedRevision:1,confirm:true,config:config()});
 const stale=await loadFixtureBackup(db,league,season,first.backupId);
 assert.equal(stale.publishable,false);assert.equal(stale.blockedBy,"calendar_revision_conflict");assert.deepEqual(stale.fixtures,plan.fixtures);
 await assert.rejects(publishFixturePlan(db,league,season,actor,{...req,confirm:true,planHash:first.planHash}),/calendar_revision_conflict/);
 await assert.rejects(loadFixtureBackup(db,"other",season,first.backupId),/fixture_backup_not_found/);
 sql.close();
});
test("manual drafts accept incomplete fields, validate reviewed revision, and publish stable fixture identity",async()=>{
 const {db,sql}=await fixture(),league="Zenith",season="sandbox-weekend",actor=900001;
 await saveSeasonCalendar(db,league,season,actor,{expectedRevision:0,confirm:true,config:config()});
 let d=await saveFixtureDraft(db,league,actor,{expectedRevision:0,fields:{roomNumber:"Room 04"}});
 assert.equal(d.fields.seasonId,null);assert.equal(d.revision,1);assert.equal(d.status,"draft");
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,1);
 const incomplete=await previewFixtureDraft(db,league,{draftId:d.draftId,expectedRevision:1});
 assert.equal(incomplete.ready,false);assert.ok(incomplete.issues.includes("missing_seasonId"));
 const fields={seasonId:season,stage:"regular",roundKey:"week-1",division:"3v3",homeTeamKey:"sandbox-home",awayTeamKey:"sandbox-away",roomNumber:"Room 04"};
 d=await saveFixtureDraft(db,league,actor,{draftId:d.draftId,expectedRevision:1,fields});
 await assert.rejects(saveFixtureDraft(db,league,actor,{draftId:d.draftId,expectedRevision:1,fields}),/draft_revision_conflict/);
 const review=await previewFixtureDraft(db,league,{draftId:d.draftId,expectedRevision:2});
 assert.equal(review.ready,true);
 const req={draftId:d.draftId,expectedRevision:2,expectedCalendarRevision:review.calendarRevision,confirm:true};
 await assert.rejects(publishFixtureDraft(db,league,actor,{...req,confirm:false}),/draft_confirmation_required/);
 await assert.rejects(publishFixtureDraft(db,league,actor,{...req,expectedCalendarRevision:0}),/calendar_revision_conflict/);
 const published=await publishFixtureDraft(db,league,actor,req);
 assert.equal(published.status,"published");assert.equal(published.matchId,d.draftId);
 assert.deepEqual(await publishFixtureDraft(db,league,actor,req),published);
 const m=sql.prepare("SELECT status,manual_room_number,round_key FROM matches WHERE match_id=?").get(published.matchId);
 assert.equal(m.status,"unscheduled");assert.equal(m.manual_room_number,"Room 04");assert.equal(m.round_key,"week-1");
 assert.equal(sql.prepare("SELECT count(*) n FROM match_room_assignments").get().n,0);
 await assert.rejects(saveFixtureDraft(db,league,actor,{draftId:d.draftId,expectedRevision:2,fields}),/draft_closed/);
 const duplicate=await saveFixtureDraft(db,league,actor,{expectedRevision:0,fields});
 assert.equal((await previewFixtureDraft(db,league,{draftId:duplicate.draftId,expectedRevision:1})).ready,false);
 const cancelled=await cancelFixtureDraft(db,league,actor,{draftId:duplicate.draftId,expectedRevision:1,confirm:true});
 assert.equal(cancelled.status,"cancelled");
 assert.equal((await listFixtureDrafts(db,league)).drafts.length,2);
 assert.equal((await listFixtureDrafts(db,"other")).drafts.length,0);
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,2);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
test("draft scheduled publication validates window, preserves time and queues notice atomically",async()=>{
 const {db,sql}=await fixture(),league="Zenith",season="sandbox-weekend",actor=900001;
 await saveSeasonCalendar(db,league,season,actor,{expectedRevision:0,confirm:true,config:config()});
 const fields={seasonId:season,roundKey:"week-1",division:"3v3",homeTeamKey:"sandbox-home",awayTeamKey:"sandbox-away",scheduledStartAt:easternMidnight("2027-03-14")};
 let d=await saveFixtureDraft(db,league,actor,{expectedRevision:0,fields});
 const outside=await previewFixtureDraft(db,league,{draftId:d.draftId,expectedRevision:1});
 assert.equal(outside.ready,false);assert.ok(outside.issues.includes("outside_competitive_window"));
 fields.scheduledStartAt=easternMidnight("2027-03-10")+3600;
 d=await saveFixtureDraft(db,league,actor,{draftId:d.draftId,expectedRevision:1,fields});
 const p=await previewFixtureDraft(db,league,{draftId:d.draftId,expectedRevision:2});
 assert.equal(p.ready,true);
 await publishFixtureDraft(db,league,actor,{draftId:d.draftId,expectedRevision:2,expectedCalendarRevision:1,confirm:true});
 const m=sql.prepare("SELECT scheduled_start_at,schedule_version,status FROM matches WHERE match_id=?").get(d.draftId);
 assert.equal(m.scheduled_start_at,fields.scheduledStartAt);assert.equal(m.schedule_version,1);assert.equal(m.status,"scheduled");
 assert.equal(sql.prepare("SELECT count(*) n FROM schedule_notification_outbox WHERE match_id=? AND kind='override'").get(d.draftId).n,1);sql.close();
});

import {previewFixtureImport,importFixtureDrafts,auditFixtureSchedule,administerFixture,listFixtureAdministration,listScheduleDelivery,retryScheduleDelivery} from "../backend/api/src/scheduling/fixture-management.js";
test("bulk import validates all rows, preserves incomplete drafts, and retries idempotently",async()=>{
 const {db,sql}=await fixture(),league="Zenith",actor=900001;
 const invalid=await previewFixtureImport({rows:[{}, {homeTeamKey:"same",awayTeamKey:"same"}]});
 assert.equal(invalid.ready,false);assert.equal(invalid.issues[0].row,2);
 const rows=[{roomNumber:"04"},{seasonId:"sandbox-weekend",roundKey:"week-2"}];
 const p=await previewFixtureImport({rows});assert.equal(p.ready,true);
 const req={rows,batchId:"bulk-1",contentHash:p.contentHash,confirm:true};
 await assert.rejects(importFixtureDrafts(db,league,actor,{...req,contentHash:"bad"}),/fixture_import_changed/);
 const a=await importFixtureDrafts(db,league,actor,req);
 assert.deepEqual(await importFixtureDrafts(db,league,actor,req),a);
 assert.equal(a.draftIds.length,2);
 assert.equal(sql.prepare("SELECT count(*) n FROM fixture_draft_revisions").get().n,2);
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,1);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
test("audit detects incomplete schedule; guarded room correction and cancellation preserve evidence boundaries",async()=>{
 const {db,sql}=await fixture(),league="Zenith",season="sandbox-weekend",actor=900001;
 await saveSeasonCalendar(db,league,season,actor,{expectedRevision:0,confirm:true,config:config()});
 const incomplete=await auditFixtureSchedule(db,league,season,"3v3");
 assert.equal(incomplete.valid,false);assert.ok(incomplete.issues.some(i=>i.kind==="weekly_quota"));
 const req={division:"3v3",seed:42,expectedRevision:1};
 const p=await previewFixturePlan(db,league,season,req);
 const published=await publishFixturePlan(db,league,season,actor,{...req,confirm:true,planHash:p.planHash});
 assert.equal((await auditFixtureSchedule(db,league,season,"3v3")).valid,true);
 const matchId=published.fixtures[0].matchId;
 const action={matchId,kind:"room",roomNumber:"09",reason:"correct annotation",expectedRevision:0,expectedScheduleVersion:0,confirm:true};
 const corrected=await administerFixture(db,league,actor,action);assert.equal(corrected.roomNumber,"09");assert.equal(corrected.revision,1);
 await assert.rejects(administerFixture(db,league,actor,action),/fixture_revision_conflict/);
 const other=published.fixtures[1].matchId;
 sql.prepare("INSERT INTO match_submission_receipts(receipt_id,league_id,match_id,team_key,source,sha256,raw_object_key,created_at) VALUES('protected',?,?,?,?,?,?,?)").run(league,other,published.fixtures[1].homeTeamKey,"manual","a".repeat(64),"evidence",1);
 await assert.rejects(administerFixture(db,league,actor,{...action,matchId:other,kind:"cancel"}),/fixture_locked/);
 const cancelled=await administerFixture(db,league,actor,{...action,kind:"cancel",expectedRevision:1});
 assert.equal(cancelled.status,"cancelled");assert.equal(cancelled.scheduleVersion,1);
 const notice=sql.prepare("SELECT payload_json,state FROM schedule_notification_outbox WHERE match_id=? AND schedule_version=1").get(matchId);
 assert.equal(JSON.parse(notice.payload_json).cancelled,true);assert.equal(notice.state,"pending");
 const {deliverScheduleNotices}=await import("../backend/api/src/scheduling/notification-outbox.js");
 const sent=[];await deliverScheduleNotices({},db,league,{now:Math.floor(Date.now()/1000)+5,send:async(kind,payload)=>{sent.push(payload);return {posted:true};}});
 assert.equal(sent.filter(n=>n.cancelled===true&&n.matchId===matchId).length,1);
 assert.equal(sql.prepare("SELECT count(*) n FROM fixture_admin_actions").get().n,2);
 assert.equal(sql.prepare("SELECT count(*) n FROM matches").get().n,7);
 assert.equal((await auditFixtureSchedule(db,league,season,"3v3")).valid,false);
 assert.equal((await listFixtureAdministration(db,league,season)).fixtures.length,7);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);sql.close();
});
test("failed scheduling notification can be explicitly requeued but not duplicated by retry",async()=>{
 const {db,sql}=await fixture(),league="Zenith",actor=900001;
 sql.prepare("INSERT INTO schedule_notification_outbox(event_id,league_id,match_id,schedule_version,kind,payload_json,state,attempts,next_attempt_at,created_at) VALUES('failure',?,'sandbox-match-1',0,'overdue','{}','failed',12,1,1)").run(league);
 const before=await listScheduleDelivery(db,league);assert.equal(before.notices.length,1);
 const req={kind:"notice",eventId:"failure",reason:"fixed channel",confirm:true};
 await assert.rejects(retryScheduleDelivery(db,league,actor,{...req,confirm:false}),/invalid_delivery_retry/);
 assert.equal((await retryScheduleDelivery(db,league,actor,req)).status,"queued");
 await assert.rejects(retryScheduleDelivery(db,league,actor,req),/delivery_not_retryable/);
 const after=sql.prepare("SELECT state,attempts FROM schedule_notification_outbox WHERE event_id='failure'").get();
 assert.equal(after.state,"pending");assert.equal(after.attempts,0);
 assert.equal(sql.prepare("SELECT count(*) n FROM ops_audit_events WHERE event_type='admin.schedule.delivery.retry'").get().n,1);
 sql.close();
});
