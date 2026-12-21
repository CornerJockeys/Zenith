import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {recordSeasonRatingOpeningPolicy,previewSeasonRatingSeed,recordSeasonRatingSeed,readSeasonRatingSeed} from '../backend/api/src/season-rating-opening.js';
const now=1800000000,accountId='11111111-2222-3333-4444-555555555555';
const placement={method:'zenith_trophy_cotd_v1',cotdWeight:.6,minCotdSamples:2,cotdWindowDays:90,maxEvidenceAgeDays:7,maxSignalGap:1000,trophyCurve:[{points:0,rating:0},{points:10000,rating:1000},{points:1000000,rating:2000}],cotdCurve:[{division:1,rating:2000},{division:21,rating:1000},{division:100,rating:0}]};
const ffa={method:'ffa_pairwise_scrim_v1',kBase:20,kBonus:40,kDecay:.1,denominator:400};
const evidence={source:'tmio_staff_reviewed',accountId,observedAt:now,trophyPoints:10000,cotdWindowComplete:true,cotdEntries:[{competitionId:'a',playedAt:now-100,division:20},{competitionId:'b',playedAt:now-200,division:22}]};
function fixture(){
 const s=new DatabaseSync(':memory:');s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE league_admins(league_id TEXT,tmid_number INTEGER,status TEXT);
 CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,tm_account_id TEXT,membership_status TEXT,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE seasons(league_id TEXT,season_id TEXT,status TEXT,ends_at INTEGER,PRIMARY KEY(league_id,season_id));
 CREATE TABLE scrim_accepted_results(league_id TEXT,scrim_id TEXT,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_intake_sessions(league_id TEXT,season_id TEXT,policy TEXT,created_at INTEGER);
 INSERT INTO league_admins VALUES('Zenith',1,'active');
 INSERT INTO player_records VALUES('Zenith',1,'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee','active'),('Zenith',2,'${accountId}','active'),('Zenith',3,'11111111-2222-3333-4444-666666666666','active');
 INSERT INTO seasons VALUES('Zenith','s1','registration',NULL),('Zenith','beta','active',NULL),('Zenith','s2','planned',NULL);`);
 for(const file of ['0070_scrim_elo_ledger.sql','0072_player_salary_history.sql','0127_season_rating_opening.sql'])s.exec(readFileSync(new URL('../backend/api/migrations/'+file,import.meta.url),'utf8'));
 const db={prepare:sql=>({bind:(...params)=>({first:async()=>s.prepare(sql).get(...params)??null,run:async()=>s.prepare(sql).run(...params)})})};
 const args={leagueId:'Zenith',seasonId:'s1',actorTmidNumber:1,tmidNumber:2};
 const policyInput={confirm:true,reason:'Approved calibration',expectedRevision:0,placement,ffa,provisionalScrims:10};
 const approve=(input=policyInput,overrides={})=>recordSeasonRatingOpeningPolicy(db,{...args,...overrides,input},{now});
 const preview=(ev=evidence,overrides={})=>previewSeasonRatingSeed(db,{...args,...overrides,input:{expectedPolicyRevision:1,evidence:ev}},{now});
 const seed=(input,overrides={},at=now)=>recordSeasonRatingSeed(db,{...args,...overrides,input},{now:at});
 return {s,db,args,approve,preview,seed,policyInput};
}
const confirm=p=>({confirm:true,reason:'Reviewed placement',expectedPolicyRevision:1,expectedRating:p.placement.candidate.rating,expectedEvidenceSha256:p.evidenceSha256,evidence});
test('approved policy and reviewed evidence atomically seed matching salary and Elo; retry is idempotent',async()=>{
 const f=fixture();try{
  await assert.rejects(f.preview(),/season_rating_policy_required/);
  assert.equal((await f.approve()).revision,1);assert.equal((await f.approve()).revision,1);
  const p=await f.preview();assert.equal(p.placement.candidate.rating,1000);assert.equal(f.s.prepare('SELECT count(*) n FROM season_rating_seeds').get().n,0);
  const input=confirm(p),entry=await f.seed(input);assert.equal(entry.rating,1000);assert.equal(entry.salary,100);assert.equal(entry.scrimsPlayed,0);assert.equal(entry.matchesPlayed,0);assert.equal(entry.provisional,true);
  assert.deepEqual(await f.seed(input,{},now+30*86400),entry);
  assert.equal(f.s.prepare('SELECT salary_half_units FROM player_salary_history').get().salary_half_units,200);
  assert.equal(f.s.prepare('SELECT count(*) n FROM player_salary_history').get().n,1);
  assert.equal((await readSeasonRatingSeed(f.db,f.args)).entry.rating,1000);
  assert.equal((await f.preview()).status,'already_seeded');
  assert.throws(()=>f.s.exec('UPDATE season_rating_seeds SET rating=1005'),/season_rating_seed_immutable/);
  assert.throws(()=>f.s.exec('DELETE FROM season_rating_opening_policies'),/season_rating_opening_immutable/);
 }finally{f.s.close()}
});
test('reject unauthorized, changed policy, changed rating/evidence, stale/incomplete or returning players',async()=>{
 const f=fixture();try{
  await assert.rejects(f.approve(f.policyInput,{actorTmidNumber:3}),/league_admin_required/);
  await f.approve();await assert.rejects(f.approve({...f.policyInput,provisionalScrims:11}),/season_rating_opening_conflict/);
  const p=await f.preview(),input=confirm(p);
  await assert.rejects(f.seed({...input,expectedRating:1005}),/season_rating_seed_conflict/);
  await assert.rejects(f.seed({...input,evidence:{...evidence,trophyPoints:10001}}),/season_rating_seed_conflict/);
  await assert.rejects(f.seed(input,{actorTmidNumber:3}),/league_admin_required/);
  await assert.rejects(f.seed(input,{},now+8*86400),/season_rating_seed_conflict/);
  assert.equal((await f.preview({...evidence,cotdWindowComplete:false})).status,'review_required');
  f.s.exec("INSERT INTO player_salary_history VALUES('Zenith','beta',2,1,1799999000,200,1,'previous',1799999000)");
  await assert.rejects(f.seed(input),/season_rating_seed_conflict/);
  assert.equal(f.s.prepare('SELECT count(*) n FROM season_rating_seeds').get().n,0);
 }finally{f.s.close()}
});
test('DB fence rolls back seed when salary insertion fails and prevents old seed paths',async()=>{
 const f=fixture();try{
  await f.approve();const p=await f.preview(),input=confirm(p);
  f.s.exec("CREATE TRIGGER force_salary_failure BEFORE INSERT ON player_salary_history BEGIN SELECT RAISE(ABORT,'forced_failure'); END");
  await assert.rejects(f.seed(input),/forced_failure/);
  assert.equal(f.s.prepare('SELECT count(*) n FROM season_rating_seeds').get().n,0);
  assert.equal(f.s.prepare('SELECT count(*) n FROM player_salary_history').get().n,0);
  f.s.exec("DROP TRIGGER force_salary_failure");
  assert.equal((await f.seed(input)).rating,1000);
  // The legacy model cannot initialize in an explicitly enrolled season.
  assert.throws(()=>f.s.exec("INSERT INTO scrim_elo_ledger(league_id,season_id,tmid_number,sequence,policy_revision,entry_kind,effective_at,recorded_at,rating,rounds_played,provisional,actor_tmid_number,reason) VALUES('Zenith','s1',3,1,1,'seed',1800000000,1800000000,1000,0,1,1,'legacy')"),/season_rating_opening_conflict/);
  assert.throws(()=>f.s.exec("INSERT INTO season_rating_seeds SELECT league_id,season_id,3,policy_revision,rating,salary_half_units,0,0,evidence_json,evidence_sha256,preview_json,actor_tmid_number,reason,recorded_at FROM season_rating_seeds"),/season_rating_seed_conflict/);
 }finally{f.s.close()}
});
