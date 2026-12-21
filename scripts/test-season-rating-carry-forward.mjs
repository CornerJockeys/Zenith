import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareSeasonClosingDraft,readSeasonClosingArchive} from '../backend/api/src/season-closing-record.js';
import {previewSeasonCarryForwardLink,recordSeasonCarryForwardLink,previewSeasonCarryForwardSeed,recordSeasonCarryForwardSeed} from '../backend/api/src/season-rating-carry-forward.js';
import {recordSeasonRatingOpeningPolicy,previewSeasonRatingSeed,recordSeasonRatingSeed} from '../backend/api/src/season-rating-opening.js';
const account='11111111-2222-3333-4444-555555555555';
const a={leagueId:'Zenith',seasonId:'S2',sourceSeasonId:'S1',actorTmidNumber:1,tmidNumber:2};
const placement={method:'zenith_trophy_cotd_v1',cotdWeight:.6,minCotdSamples:2,cotdWindowDays:90,maxEvidenceAgeDays:7,maxSignalGap:1000,trophyCurve:[{points:0,rating:0},{points:10000,rating:1000},{points:1000000,rating:2000}],cotdCurve:[{division:1,rating:2000},{division:21,rating:1000},{division:100,rating:0}]};
const ffa={method:'ffa_pairwise_scrim_v1',kBase:20,kBonus:40,kDecay:.1,denominator:400};
const begin=1800000000,cutoff=begin+1000,now=cutoff+100;
async function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE seasons(league_id,season_id,status,starts_at,ends_at,PRIMARY KEY(league_id,season_id));
 CREATE TABLE player_records(league_id,tmid_number,tm_account_id,membership_status,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE league_admins(league_id,tmid_number,status);
 CREATE TABLE verification_config_generations(league_id,generation);
 -- Existing synthetic settlement/transport fixture. The actual 0138 view is
 -- independently exercised in test-season-settlement-coverage.mjs.
 CREATE TABLE season_closing_source_gaps(league_id,season_id,revision);
 CREATE TABLE current_competition_correction_holds(league_id,season_id,target_kind,target_id);
 CREATE TABLE season_registrations(league_id,season_id,tmid_number,status);
 CREATE TABLE matches(league_id,season_id,match_id,status);
 CREATE TABLE league_competition_events(league_id,match_id);
 CREATE TABLE scrim_intake_sessions(league_id,season_id,scrim_id,queue_key,policy,status,created_at,closed_at,evidence_revision);
 CREATE TABLE scrim_accepted_results(league_id,scrim_id,result_sha256,verified_at,rating_applied_at,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_frozen_plans(league_id,scrim_id,plan_sha256,plan_json);
 CREATE TABLE scrim_validity_bindings(league_id,scrim_id,season_id,queue_key,policy,revision,plan_sha256);
 CREATE TABLE scrim_validity_policies(league_id,season_id,queue_key,policy,revision,enabled,rating_allowed,team_size,scoring_json);
 CREATE TABLE scrim_plan_activations(league_id,scrim_id,plan_sha256,started_at);
 CREATE TABLE scrim_intake_participants(league_id,scrim_id,tmid_number);
 CREATE TABLE scrim_elo_applications(league_id,scrim_id);
 INSERT INTO seasons VALUES('Zenith','S1','registration',${begin},${cutoff}),('Zenith','S2','registration',${cutoff+500},${cutoff+2000}),('Zenith','S3','registration',${cutoff+3000},${cutoff+4000});
 INSERT INTO player_records VALUES('Zenith',1,'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee','active'),('Zenith',2,'${account}','active'),('Zenith',3,'11111111-2222-3333-4444-666666666666','active');
 INSERT INTO league_admins VALUES('Zenith',1,'active');INSERT INTO verification_config_generations VALUES('Zenith',10);
 INSERT INTO season_registrations VALUES('Zenith','S1',2,'active'),('Zenith','S2',2,'active'),('Zenith','S2',3,'active');
 INSERT INTO matches VALUES('Zenith','S1','m1','played');INSERT INTO league_competition_events VALUES('Zenith','m1');`);
 for(const name of ['0070_scrim_elo_ledger.sql','0072_player_salary_history.sql','0127_season_rating_opening.sql','0128_season_ffa_rating_applications.sql','0130_season_closing_records.sql','0135_season_rating_carry_forward.sql'])sql.exec(readFileSync(new URL('../backend/api/migrations/'+name,import.meta.url),'utf8'));
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>sql.prepare(q).run(...args)}}}}};
 const policyInput={confirm:true,reason:'Reviewed season policy',expectedRevision:0,placement,ffa,provisionalScrims:10};
 for(const seasonId of ['S1','S2','S3'])await recordSeasonRatingOpeningPolicy(db,{...a,seasonId,input:policyInput},{now:begin});
 const evidence={source:'tmio_staff_reviewed',accountId:account,observedAt:begin,trophyPoints:10000,cotdWindowComplete:true,cotdEntries:[{competitionId:'a',playedAt:begin-100,division:20},{competitionId:'b',playedAt:begin-200,division:22}]};
 const first=await previewSeasonRatingSeed(db,{...a,seasonId:'S1',input:{expectedPolicyRevision:1,evidence}},{now:begin});
 await recordSeasonRatingSeed(db,{...a,seasonId:'S1',input:{confirm:true,reason:'Reviewed placement',expectedPolicyRevision:1,evidence,expectedEvidenceSha256:first.evidenceSha256,expectedRating:1000}},{now:begin});
 sql.exec("UPDATE seasons SET status='closed' WHERE season_id='S1'");
 const draft=await prepareSeasonClosingDraft({leagueId:'Zenith',seasonId:'S1',cutoffAt:cutoff,policy:{method:'balanced_season_streams_v1',scrimWeightBps:5000,minimumScrims:1,minimumMatches:1,singleStream:'available'},coverage:{scrims:'complete',matches:'complete'},players:[{tmidNumber:2,openingRating:1000,scrims:{rating:1000,samples:0},matches:{rating:1450,samples:3}}]});
 const close=()=>sql.prepare('INSERT INTO season_closing_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run('Zenith','S1',1,cutoff,10,draft.inputJson,draft.inputSha256,draft.settlementJson,draft.settlementSha256,1,'Synthetic acceptance fixture',cutoff+1);
 const unlock=()=>sql.exec('DROP TRIGGER season_closing_uncommissioned');
 const previewLink=(over={})=>previewSeasonCarryForwardLink(db,{...a,...over},{now});
 const approve=(p,over={})=>recordSeasonCarryForwardLink(db,{...a,...over,input:{confirm:true,reason:'Approved successor',expectedSettlementSha256:p.settlementSha256,expectedTargetStartsAt:p.targetStartsAt}},{now});
 const preview=(over={})=>previewSeasonCarryForwardSeed(db,{...a,...over},{now:now+1});
 const record=(p,over={},at=now+1)=>recordSeasonCarryForwardSeed(db,{...a,...over,input:{confirm:true,reason:'Carry forward closing salary',expectedSettlementSha256:p.source.settlementSha256,expectedEvidenceSha256:p.evidenceSha256,expectedRating:p.candidate.rating}},{now:at});
 return {sql,db,close,unlock,previewLink,approve,preview,record,evidence,draft};
}
test('uncommissioned closure cannot carry; verified synthetic closing salary creates atomic new season seed with zero samples',async()=>{
 const f=await fixture();try{
  assert.throws(()=>f.close(),/season_closing_uncommissioned/);
  await assert.rejects(f.previewLink(),/record_missing/);
  f.unlock();f.close();
  const link=await f.previewLink();assert.equal(link.status,'candidate');assert.equal((await f.approve(link)).status,'linked');assert.equal((await f.approve(link)).status,'linked');
  const p=await f.preview();assert.equal(p.candidate.rating,1450);assert.equal(p.candidate.salary,145);assert.equal(p.candidate.scrimsPlayed,0);assert.equal(p.candidate.matchesPlayed,0);
  const r=await f.record(p);assert.equal(r.salary,145);assert.equal(r.provisional,true);
  assert.deepEqual(await f.record(p,{},now+5),r);
  const state=f.sql.prepare("SELECT rating,scrims_played,matches_played,provisional FROM current_season_ffa_rating WHERE season_id='S2' AND tmid_number=2").get();
  assert.deepEqual({...state},{rating:1450,scrims_played:0,matches_played:0,provisional:1});
  assert.equal(f.sql.prepare("SELECT salary_half_units FROM player_salary_history WHERE season_id='S2' AND tmid_number=2").get().salary_half_units,290);
  assert.equal(f.sql.prepare("SELECT salary_half_units FROM player_salary_history WHERE season_id='S1' AND tmid_number=2").get().salary_half_units,200);
  assert.ok((await readSeasonClosingArchive(f.db,{leagueId:'Zenith',seasonId:'S1',revision:1})).files['player_salaries.csv'].includes('2,100,145,200,290'));
  assert.throws(()=>f.sql.exec("UPDATE season_rating_carry_forward_links SET reason='other'"),/immutable/);
  assert.throws(()=>f.sql.exec("UPDATE season_rating_seeds SET rating=1500 WHERE season_id='S2'"),/immutable/);
 }finally{f.sql.close()}
});
test('returning-player history stays fenced; wrong target, player, actor, rating and changed source denied',async()=>{
 const f=await fixture();try{
  f.unlock();f.close();const l=await f.previewLink();
  await assert.rejects(f.previewLink({actorTmidNumber:3}),/admin_required/);
  await assert.rejects(f.approve({...l,settlementSha256:'a'.repeat(64)}),/link_conflict/);
  await f.approve(l);
  await assert.rejects(f.previewLink({seasonId:'S3'}),/context_changed/);
  await assert.rejects(f.preview({tmidNumber:3}),/player_review_required/);
  const p=await f.preview();
  await assert.rejects(f.record({...p,candidate:{...p.candidate,rating:1500}}),/seed_conflict/);
  const placement=await previewSeasonRatingSeed(f.db,{...a,input:{expectedPolicyRevision:1,evidence:f.evidence}},{now});
  assert.equal(placement.status,'review_required');
  f.sql.exec("INSERT INTO current_competition_correction_holds VALUES('Zenith','S1','match','m1')");
  await assert.rejects(f.record(p),/context_changed/);
  f.sql.exec("DELETE FROM current_competition_correction_holds");
  f.sql.exec("UPDATE verification_config_generations SET generation=11");
  await assert.rejects(f.record(p),/context_changed/);
  f.sql.exec("UPDATE verification_config_generations SET generation=10");
  f.sql.exec("UPDATE season_registrations SET status='withdrawn' WHERE season_id='S2' AND tmid_number=2");
  await assert.rejects(f.record(p),/registration_required/);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM season_rating_seeds WHERE season_id='S2'").get().n,0);
 }finally{f.sql.close()}
});
test('SQL independently rejects forged carry-forward amount and fresh-placement bypass',async()=>{
 const f=await fixture();try{
  f.unlock();f.close();await f.approve(await f.previewLink());const p=await f.preview();
  const direct=(rating,evidence=p.source,preview=p)=>f.sql.prepare('INSERT INTO season_rating_seeds(league_id,season_id,tmid_number,policy_revision,rating,salary_half_units,evidence_json,evidence_sha256,preview_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,1,?,?,?,?,?,?,?,?)').run('Zenith','S2',2,rating,rating/5,JSON.stringify(evidence),p.evidenceSha256,JSON.stringify(preview),1,'forged',now+1);
  assert.throws(()=>direct(1500,p.source,{...p,candidate:{...p.candidate,rating:1500,salaryHalfUnits:300}}),/context_changed/);
  assert.throws(()=>direct(1450,{...p.source,source:'unknown'}),/seed_conflict/);
  f.sql.prepare("INSERT INTO player_salary_history VALUES('Zenith','S2',2,1,?,280,1,'manual',?)").run(now,now);
  await assert.rejects(f.record(p),/context_changed|salary_revision_conflict/);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM season_rating_seeds WHERE season_id='S2'").get().n,0);
 }finally{f.sql.close()}
});
