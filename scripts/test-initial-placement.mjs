import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {previewInitialPlacement,previewPlayerInitialPlacement} from '../backend/api/src/season-placement.js';
const now=1800000000,accountId='11111111-2222-3333-4444-555555555555';
const policy={method:'zenith_trophy_cotd_v1',cotdWeight:.6,minCotdSamples:2,cotdWindowDays:90,maxEvidenceAgeDays:7,maxSignalGap:1000,trophyCurve:[{points:0,rating:0},{points:10000,rating:1000},{points:1000000,rating:2000}],cotdCurve:[{division:1,rating:2000},{division:21,rating:1000},{division:100,rating:0}]};
const evidence={source:'tmio_staff_reviewed',accountId,observedAt:now,trophyPoints:10000,cotdWindowComplete:true,cotdEntries:[{competitionId:'a',playedAt:now-100,division:20},{competitionId:'b',playedAt:now-200,division:22}]};
const preview=(p=policy,e=evidence)=>previewInitialPlacement(p,e,{asOf:now});
test('complete evidence uses average division, both signals and half-salary increments',()=>{
 const result=preview();assert.deepEqual(result.candidate,{rating:1000,salary:100,salaryHalfUnits:200});
 assert.equal(result.evidence.averageDivision,21);assert.equal(result.automaticAssignmentAllowed,false);assert.equal(result.competitiveCreditAllowed,false);
 const better=preview(policy,{...evidence,cotdEntries:evidence.cotdEntries.map(e=>({...e,division:1}))});
 assert.equal(better.candidate.rating,1600);
});
test('missing, incomplete, stale, out-of-range and conflicting evidence fail closed',()=>{
 for(const [p,e,reason] of [
 [policy,{...evidence,trophyPoints:null},'trophy_points_missing'],
 [policy,{...evidence,cotdEntries:[]},'cotd_sample_insufficient'],
 [policy,{...evidence,cotdWindowComplete:false},'cotd_window_not_attested'],
 [policy,{...evidence,observedAt:now-8*86400,cotdEntries:[]},'evidence_stale'],
 [policy,{...evidence,trophyPoints:1000001},'trophy_outside_calibration'],
 [{...policy,maxSignalGap:1},{...evidence,trophyPoints:0},'signals_disagree']
 ]){const r=preview(p,e);assert.equal(r.candidate,null);assert.equal(r.status,'review_required');assert.ok(r.findings.includes(reason));}
});
test('reject invalid policy and duplicate/out-of-window COTD records',()=>{
 for(const p of [{...policy,cotdWeight:1},{...policy,trophyCurve:policy.trophyCurve.toReversed()},{...policy,cotdCurve:[{division:1,rating:1},{division:2,rating:2}]}])assert.throws(()=>preview(p),/invalid_placement_input/);
 for(const e of [{...evidence,cotdEntries:[evidence.cotdEntries[0],evidence.cotdEntries[0]]},{...evidence,cotdEntries:[{...evidence.cotdEntries[0],playedAt:now+1}]},{...evidence,trophyPoints:'10000'}])assert.throws(()=>preview(policy,e),/invalid_placement_input/);
});
test('scoped preview checks active admin, account, season and existing history without writes',async()=>{
 const s=new DatabaseSync(':memory:');s.exec(`CREATE TABLE league_admins(league_id,tmid_number,status);CREATE TABLE player_records(league_id,tmid_number,tm_account_id,membership_status);
 CREATE TABLE seasons(league_id,season_id,status,ends_at);CREATE TABLE player_salary_history(league_id,season_id,tmid_number);CREATE TABLE scrim_elo_ledger(league_id,season_id,tmid_number);
 INSERT INTO league_admins VALUES('Zenith',1,'active');INSERT INTO player_records VALUES('Zenith',2,'${accountId}','active');INSERT INTO seasons VALUES('Zenith','s1','registration',NULL);`);
 const db={prepare:sql=>({bind:(...params)=>({first:async()=>s.prepare(sql).get(...params)})})};
 const args={leagueId:'Zenith',seasonId:'s1',tmidNumber:2,actorTmidNumber:1,input:{policy,evidence}};
 const run=(overrides={})=>previewPlayerInitialPlacement(db,{...args,...overrides},{asOf:now});
 assert.equal((await run()).candidate.rating,1000);
 await assert.rejects(run({actorTmidNumber:2}),/league_admin_required/);
 await assert.rejects(run({seasonId:'other'}),/placement_scope_unavailable/);
 await assert.rejects(run({input:{policy,evidence:{...evidence,accountId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}}}),/invalid_placement_input/);
 assert.equal(s.prepare('SELECT count(*) n FROM player_salary_history').get().n,0);
 s.exec("INSERT INTO player_salary_history VALUES('Zenith','beta',2)");
 const blocked=await run();assert.equal(blocked.candidate,null);assert.ok(blocked.findings.includes('existing_league_rating_history'));
 s.exec("DELETE FROM player_salary_history; INSERT INTO scrim_elo_ledger VALUES('Zenith','beta',2)");
 assert.equal((await run()).candidate,null);
 s.close();
});
