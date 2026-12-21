import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {previewSeasonSettlement,readSeasonSettlementReadiness} from '../backend/api/src/season-settlement.js';
import {buildSeasonRatingArchivePreview} from '../backend/api/src/season-archive-preview.js';
const policy={method:'balanced_season_streams_v1',scrimWeightBps:5000,minimumScrims:3,minimumMatches:2,singleStream:'review'};
const stream=(rating,samples)=>({rating,samples});
const player=(tmidNumber,s=stream(1500,100),m=stream(1000,2))=>({tmidNumber,openingRating:1250,scrims:s,matches:m});
const input=(players=[player(1)],extra={})=>({leagueId:'Zenith',seasonId:'s1',cutoffAt:1000,policy,coverage:{scrims:'complete',matches:'complete'},players,...extra});
test('EOS blends independent streams, not volume; rounded salary becomes both next-season seeds',()=>{
 const r=previewSeasonSettlement(input([player(2,stream(1502,3)),player(1,stream(1502,800))]));
 assert.equal(r.status,'calculated');assert.deepEqual(r.rows.map(x=>x.tmidNumber),[1,2]);
 for(const p of r.rows){assert.equal(p.closingRating,1250);assert.deepEqual(p.rollover,{openingRating:1250,openingSalaryHalfUnits:250,scrimRating:1250,matchRating:1250,scrimsPlayed:0,matchesPlayed:0,provisional:true});}
 const odd=previewSeasonSettlement(input([player(1,stream(1454,10),stream(1452,5))])).rows[0];
 assert.equal(odd.closingRating,1455);assert.equal(odd.closingSalaryHalfUnits/2,145.5);
 assert.equal(r.officialSalaryChanged,false);assert.equal(r.finalizationAvailable,false);
});
test('no samples preserves opening; one stream and low samples require explicit handling',()=>{
 const absent=stream(1250,0);
 let r=previewSeasonSettlement(input([player(1,absent,absent)]));
 assert.equal(r.rows[0].reason,'no_activity_preserve_opening');
 assert.equal(r.rows[0].closingRating,1250);
 assert.equal(previewSeasonSettlement(input([player(1,absent)])).rows[0].reason,'single_stream_requires_review');
 r=previewSeasonSettlement(input([player(1,absent)],{policy:{...policy,singleStream:'available'}}));
 assert.equal(r.rows[0].closingRating,1000);
 assert.equal(previewSeasonSettlement(input([player(1,stream(1600,1))])).rows[0].reason,'insufficient_samples');
});
test('missing, stale, contradictory and duplicate source data never become a zero-sample carryover',()=>{
 const r=previewSeasonSettlement(input([player(1,stream(1300,5),null)],{coverage:{scrims:'complete',matches:'missing'}}));
 assert.equal(r.status,'review');assert.equal(r.rows[0].rollover,null);
 assert.deepEqual(r.blockers,['match_history_missing']);
 assert.throws(()=>previewSeasonSettlement(input([player(1,stream(1300,5),null)])),/coverage_mismatch/);
 assert.throws(()=>previewSeasonSettlement(input([player(1,stream(1500,0))])),/invalid_season_settlement_player/);
 assert.throws(()=>previewSeasonSettlement(input([player(1),player(1)])),/invalid_season_settlement_player/);
 assert.throws(()=>previewSeasonSettlement(input([player(1)],{policy:{...policy,scrimWeightBps:10000}})),/invalid_season_settlement_policy/);
 assert.equal(previewSeasonSettlement(input([player(1,stream(2000,10),stream(2000,10))])).rows[0].closingRating,2000);
});
test('draft archive is deterministic, hashed, XLS-safe, limited to approved numeric fields and never publishable',async()=>{
 const data=input([player(2,stream(1454,10),stream(1452,5)),player(1)]);
 data.discordToken='must-not-appear';
 const a=await buildSeasonRatingArchivePreview(data),b=await buildSeasonRatingArchivePreview({...data,players:[...data.players].reverse()});
 assert.deepEqual(a,b);assert.equal(a.publicationAllowed,false);assert.equal(a.manifest.status,'draft_unapproved');
 assert.ok(a.files['player_salaries.csv'].includes('2,125,145.5,250,291,weighted_streams'));
 assert.ok(!JSON.stringify(a).includes('must-not-appear'));
 for(const f of a.manifest.files){assert.equal(f.sha256,createHash('sha256').update(a.files[f.name]).digest('hex'));assert.equal(f.bytes,Buffer.byteLength(a.files[f.name]));assert.equal(f.rows,2);}
 await assert.rejects(buildSeasonRatingArchivePreview(input([player(1,stream(1250,0))])),/unresolved/);
 await assert.rejects(buildSeasonRatingArchivePreview(input([player(1)],{seasonId:'=BAD'})),/invalid_season_settlement_input/);
});
test('canonical readiness is admin-only, season scoped, reports missing records and never permits closing',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(`CREATE TABLE league_admins(league_id,tmid_number,status);CREATE TABLE seasons(league_id,season_id,status,starts_at,ends_at);
 CREATE TABLE season_rating_seeds(league_id,season_id,tmid_number);CREATE TABLE season_rating_opening_policies(league_id,season_id);
 CREATE TABLE season_registrations(league_id,season_id,tmid_number,status);CREATE TABLE matches(league_id,season_id,match_id,status);
 CREATE TABLE league_competition_events(league_id,match_id);CREATE TABLE scrim_intake_sessions(league_id,season_id,scrim_id,policy,status);
 CREATE TABLE season_ffa_rating_applications(league_id,season_id,scrim_id);CREATE TABLE current_competition_correction_holds(league_id,season_id);
 CREATE TABLE stale_season_ffa_rating(league_id,season_id);
 -- Minimal legacy readiness fixture; real coverage views are exercised by
 -- test-season-settlement-coverage.mjs using migration 0138.
 CREATE TABLE stale_season_match_rating(league_id,season_id);
 CREATE TABLE season_match_rating_policies(league_id,season_id,recorded_at);
 CREATE TABLE season_settlement_match_coverage(league_id,season_id,coverage_status);
 CREATE TABLE season_settlement_scrim_coverage(league_id,season_id,coverage_status);
 CREATE TABLE season_settlement_source_gaps(league_id,season_id,stream,reason);
 INSERT INTO league_admins VALUES('Zenith',1,'active');INSERT INTO seasons VALUES('Zenith','s1','closed',1,100),('Zenith','s2','active',100,200);
 INSERT INTO season_rating_opening_policies VALUES('Zenith','s1');INSERT INTO season_rating_seeds VALUES('Zenith','s1',1);
 INSERT INTO season_registrations VALUES('Zenith','s1',1,'active'),('Zenith','s1',2,'active'),('Zenith','s2',3,'active');
 INSERT INTO matches VALUES('Zenith','s1','m1','played'),('Zenith','s2','m2','played'),('Zenith','s1','m3','cancelled');
 INSERT INTO scrim_intake_sessions VALUES('Zenith','s1','s','competitive','closed'),('Zenith','s1','d','development','collecting');
 INSERT INTO current_competition_correction_holds VALUES('Zenith','s1');INSERT INTO stale_season_ffa_rating VALUES('Zenith','s1');`);
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null};}};}};
 const a={leagueId:'Zenith',seasonId:'s1',actorTmidNumber:1};
 const r=await readSeasonSettlementReadiness(db,a,{now:200});
 assert.deepEqual(r.counts,{openingSeeds:1,registrationsWithoutSeed:1,matches:1,matchesWithoutEvent:1,competitiveScrims:1,scrimsWithoutRating:1,correctionHolds:1});
 assert.equal(r.finalizationAvailable,false);assert.ok(r.blockers.includes('scrim_history_stale'));
 await assert.rejects(readSeasonSettlementReadiness(db,{...a,actorTmidNumber:2}),/league_admin_required/);
 await assert.rejects(readSeasonSettlementReadiness(db,{...a,seasonId:'other'}),/scope_unavailable/);
 sql.close();
});
