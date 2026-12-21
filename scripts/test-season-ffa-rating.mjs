import {readPlayerSeasonProfile,formatDiscordSeasonProfile,handlePlayerSeasonProfile} from '../backend/api/src/player-season-profile.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareSeasonFfaRatingApplication,readSeasonFfaRating} from '../backend/api/src/season-ffa-rating.js';
const hash='a'.repeat(64),plan='b'.repeat(64);
function fixture(){
 const s=new DatabaseSync(':memory:');
 s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE seasons(league_id,season_id,status,ends_at);
 CREATE TABLE season_rating_opening_policies(league_id,season_id,revision,ffa_json,provisional_scrims,recorded_at,PRIMARY KEY(league_id,season_id,revision));
 CREATE TABLE season_rating_seeds(league_id,season_id,tmid_number,rating,scrims_played,matches_played,recorded_at,PRIMARY KEY(league_id,season_id,tmid_number));
 CREATE TABLE scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,status,created_at,closed_at,evidence_revision);
 CREATE TABLE scrim_accepted_results(league_id,scrim_id,result_sha256,verified_at,rating_applied_at,PRIMARY KEY(league_id,scrim_id));
 CREATE TABLE scrim_frozen_plans(league_id,scrim_id,plan_sha256,plan_json);
 CREATE TABLE scrim_validity_bindings(league_id,scrim_id,season_id,queue_key,policy,revision,plan_sha256);
 CREATE TABLE scrim_validity_policies(league_id,season_id,queue_key,policy,revision,enabled,rating_allowed,team_size,scoring_json);
 CREATE TABLE scrim_plan_activations(league_id,scrim_id,plan_sha256,started_at);
 CREATE TABLE scrim_intake_participants(league_id,scrim_id,tmid_number);
 CREATE TABLE scrim_elo_applications(league_id,scrim_id);
 CREATE TABLE current_competition_correction_holds(league_id,target_kind,target_id);
 INSERT INTO seasons VALUES('Z','s','active',1000);
 INSERT INTO season_rating_opening_policies VALUES('Z','s',1,'{"method":"ffa_pairwise_scrim_v1","kBase":20,"kBonus":40,"kDecay":0.1,"denominator":400}',2,10);
 INSERT INTO season_rating_seeds VALUES('Z','s',1,1600,0,0,20),('Z','s',2,1200,0,0,20),('Z','s',3,1300,0,0,20),('Z','s',4,1400,0,0,20);
 INSERT INTO scrim_validity_policies VALUES('Z','s','q','competitive',1,1,1,1,'{"method":"ffa_map_placement_v1"}');`);
 s.exec(readFileSync(new URL('../backend/api/migrations/0128_season_ffa_rating_applications.sql',import.meta.url),'utf8'));
 const add=(id,start,close)=>{
  s.prepare("INSERT INTO scrim_intake_sessions VALUES('Z',?,'s','q','competitive','closed',?,?,1)").run(id,start-1,close);
  s.prepare("INSERT INTO scrim_accepted_results VALUES('Z',?,?,?,NULL)").run(id,hash,close+1);
  s.prepare("INSERT INTO scrim_frozen_plans VALUES('Z',?,?,?)").run(id,plan,'{"sidePolicyVersion":"ffa-slot-order-v1"}');
  s.prepare("INSERT INTO scrim_validity_bindings VALUES('Z',?,'s','q','competitive',1,?)").run(id,plan);
  s.prepare("INSERT INTO scrim_plan_activations VALUES('Z',?,?,?)").run(id,plan,start);
  for(let n=1;n<=4;n++)s.prepare("INSERT INTO scrim_intake_participants VALUES('Z',?,?)").run(id,n);
  return {schema:'zenith.scrim-economy-input.v1',status:'accepted',ratingAllowed:true,leagueId:'Z',seasonId:'s',scrimId:id,queueKey:'q',policy:'competitive',resultSha256:hash,result:{schema:'zenith.scrim-accepted-ffa-placement.v1',leagueId:'Z',seasonId:'s',scrimId:id,queueKey:'q',policy:'competitive',planSha256:plan,evidenceRevision:1,validityRevision:1,startedAt:start,closedAt:close,finishOrder:[{tmidNumber:2,position:1},{tmidNumber:1,position:2},{tmidNumber:3,position:3},{tmidNumber:4,position:4}]}};
 };
 const db={prepare:sql=>({bind:(...p)=>({first:async()=>s.prepare(sql).get(...p)??null,all:async()=>({results:s.prepare(sql).all(...p)})})})};
 const prepare=input=>prepareSeasonFfaRatingApplication(db,input,{now:500});
 const insert=p=>s.prepare('INSERT INTO season_ffa_rating_applications VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(p.leagueId,p.scrimId,p.seasonId,p.policyRevision,p.resultSha256,p.planSha256,p.evidenceRevision,p.validityRevision,p.startedAt,p.closedAt,p.appliedAt,JSON.stringify(p.updates));
 const count=()=>s.prepare('SELECT count(*) n FROM season_ffa_rating_entries').get().n;
 return {s,db,add,prepare,insert,count};
}
test('staged FFA full scrim update rewards an underdog, but shipped DB gate forbids writes',async()=>{
 const f=fixture();try{
  const input=f.add('a',30,40),p=await f.prepare(input);
  assert.equal(p.updates.length,4);assert.ok(p.updates.find(x=>x.tmidNumber===2).ratingDelta>30);
  assert.ok(p.updates.find(x=>x.tmidNumber===1).ratingDelta<0);
  assert.ok(p.updates.every(x=>x.oldScrimsPlayed===0&&x.newScrimsPlayed===1&&x.provisional));
  assert.throws(()=>f.insert(p),/season_ffa_rating_uncommissioned/);assert.equal(f.count(),0);
  await assert.rejects(f.prepare({...input,policy:'development'}),/season_ffa_authoritative_result_required/);
  await assert.rejects(f.prepare({...input,result:{...input.result,schema:'zenith.scrim-reviewed-scoring.v1'}}),/season_ffa_authoritative_result_required/);
 }finally{f.s.close()}
});
test('isolated future commissioning rehearsal: atomic four entries, decay, stale and duplicate rejection',async()=>{
 const f=fixture();try{
  const one=f.add('a',30,40),p=await f.prepare(one);
  // TEST ONLY: remove the unconditional lock in this disposable in-memory DB.
  f.s.exec('DROP TRIGGER season_ffa_rating_uncommissioned');
  f.s.exec("CREATE TRIGGER forced_failure BEFORE INSERT ON season_ffa_rating_entries WHEN NEW.tmid_number=4 BEGIN SELECT RAISE(ABORT,'forced_failure'); END");
  assert.throws(()=>f.insert(p),/forced_failure/);assert.equal(f.count(),0);assert.equal(f.s.prepare('SELECT count(*) n FROM season_ffa_rating_applications').get().n,0);
  f.s.exec('DROP TRIGGER forced_failure');
  f.insert(p);assert.equal(f.count(),4);assert.throws(()=>f.insert(p),/season_ffa_prior_changed|UNIQUE constraint failed/);
  const two=f.add('b',50,60),next=await f.prepare(two);
  assert.ok(next.updates.every(x=>x.oldScrimsPlayed===1&&x.newScrimsPlayed===2&&x.kFactor<60&&!x.provisional));
  const bad=structuredClone(next);bad.updates[0].oldRating++;
  assert.throws(()=>f.insert(bad),/season_ffa_prior_changed/);assert.equal(f.count(),4);
  f.insert(next);assert.equal(f.count(),8);
  const state=await readSeasonFfaRating(f.db,{leagueId:'Z',seasonId:'s',tmidNumber:2});assert.equal(state.entry.scrimsPlayed,2);assert.equal(state.entry.matchesPlayed,0);
  f.s.exec("INSERT INTO current_competition_correction_holds VALUES('Z','scrim','a')");
  assert.equal((await readSeasonFfaRating(f.db,{leagueId:'Z',seasonId:'s',tmidNumber:2})).status,'stale_history');
  const three=f.add('c',70,80);await assert.rejects(f.prepare(three),/season_ffa_context_changed/);
 }finally{f.s.close()}
});
test('out-of-order overlapping sessions and duplicate racer positions are rejected',async()=>{
 const f=fixture();try{
  const a=f.add('a',30,40),b=f.add('b',35,45);
  f.s.exec('DROP TRIGGER season_ffa_rating_uncommissioned');
  const p=await f.prepare(a);assert.throws(()=>f.insert(p),/season_ffa_earlier_or_overlapping_scrim/);
  const bad=structuredClone(b);bad.result.finishOrder[0].position=2;
  await assert.rejects(f.prepare(bad),/invalid_ffa_elo_field/);
  assert.equal(f.count(),0);
 }finally{f.s.close()}
});

test('season profile reads public opening and current salary independently, scopes identity and hides stale rating',async()=>{
 const f=fixture();try{
  f.s.exec(`ALTER TABLE season_rating_seeds ADD COLUMN salary_half_units;
   UPDATE season_rating_seeds SET salary_half_units=rating/5;
   ALTER TABLE season_rating_seeds ADD COLUMN evidence_json DEFAULT '{"private":"do-not-export"}';
   CREATE TABLE player_records(league_id,tmid_number,tm_name,discord_user_id,membership_status,tm_account_id);
   CREATE TABLE player_salary_history(league_id,season_id,tmid_number,revision,effective_at,salary_half_units,reason);
   INSERT INTO player_records VALUES('Z',1,'One','10000000000000001','active','private-one'),('Z',2,'Two','10000000000000002','active','private-two'),('Z',3,'Three','10000000000000003','inactive','private-three'),('Z',4,'Four','10000000000000004','active','private-four'),('Other',1,'Wrong','10000000000000005','active','private-other'),('Z',5,'Unseeded','10000000000000006','active','private-five');
   INSERT INTO player_salary_history VALUES('Z','s',1,1,20,320,'private-reason'),('Z','s',1,2,45,321,'private-reason'),('Z','s',1,3,900,999,'future'),('Other','s',1,1,20,100,'wrong');`);
  const actor='10000000000000001',scope={leagueId:'Z',actorDiscordId:actor},profile=(overrides={})=>readPlayerSeasonProfile(f.db,{...scope,...overrides},{now:500});
  let p=await profile();assert.equal(p.tmidNumber,1);assert.equal(p.opening.rating,1600);assert.equal(p.opening.salary,160);assert.equal(p.salary.value,160.5);assert.equal(p.scrimRating.entry.rating,1600);assert.equal(p.scrimRating.entry.scrimsPlayed,0);assert.equal(p.matchRating.status,'not_commissioned');
  assert.doesNotMatch(JSON.stringify(p),/private-|do-not-export|discord|accountId|actorTmidNumber/);
  assert.match(formatDiscordSeasonProfile(p),/Published salary: 160.5/);
  assert.equal((await profile({tmidNumber:2})).tmidNumber,2);const unseeded=await profile({tmidNumber:5});assert.equal(unseeded.opening,null);assert.equal(unseeded.salary,null);assert.equal(unseeded.scrimRating.status,'uninitialized');
  for(const attempt of [{actorDiscordId:'10000000000000003'},{actorDiscordId:'10000000000000005'},{tmidNumber:3},{seasonId:'missing'},{tmidNumber:999}])await assert.rejects(profile(attempt),/player_profile_unavailable/);
  const url=(q='')=>new URL('https://internal/api/activity/player-season-profile'+q);
  const ok=await handlePlayerSeasonProfile(f.db,url(), 'Z',actor);assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'no-store');assert.equal((await ok.json()).tmidNumber,1);
  for(const q of ['?tmid=2&tmid=1','?actorDiscordId=10000000000000002','?tmid=0','?tmid=1234567890123456','?seasonId=']){const r=await handlePlayerSeasonProfile(f.db,url(q),'Z',actor);assert.ok([400,404].includes(r.status),q);}
  const result=await f.prepare(f.add('a',30,40));f.s.exec('DROP TRIGGER season_ffa_rating_uncommissioned');f.insert(result);
  p=await profile();assert.equal(p.scrimRating.entry.scrimsPlayed,1);assert.notEqual(p.scrimRating.entry.rating,p.opening.rating);assert.equal(p.salary.value,160.5);
  f.s.exec("INSERT INTO current_competition_correction_holds VALUES('Z','scrim','a')");
  p=await profile();assert.equal(p.scrimRating.status,'stale_history');assert.equal(p.scrimRating.entry,null);assert.equal(p.salary.value,160.5);assert.match(formatDiscordSeasonProfile(p),/Under review/);
  f.s.exec("UPDATE seasons SET status='closed'");await assert.rejects(profile(),/player_profile_unavailable/);assert.equal((await profile({seasonId:'s'})).seasonStatus,'closed');
 }finally{f.s.close()}
});

test('self profile CSV preserves missing values and neutralizes spreadsheet formulas',async()=>{
 const {playerSeasonProfileCsv}=await import('../activity/src/player-season-profile.ts');
 const p={schema:'zenith.player-season-profile.v1',seasonId:'s',seasonStatus:'active',tmidNumber:1,displayName:'  =HYPERLINK("unsafe")',asOf:500,opening:null,salary:{value:0,effectiveAt:20},scrimRating:{status:'uninitialized',entry:null},matchRating:{status:'not_commissioned'},seasonFinalization:{status:'not_commissioned'}};
 const csv=playerSeasonProfileCsv(p);assert.match(csv,/"'  =HYPERLINK\(""unsafe""\)"/);assert.match(csv,/"","0","20","uninitialized"/);assert.ok(csv.endsWith('\r\n'));
 assert.doesNotMatch(csv,/private|undefined|null/);
});
