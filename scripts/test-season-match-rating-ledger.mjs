import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {planMatchPlacementCandidate} from '../backend/api/src/season-match-rating-candidate.js';
import {readSeasonMatchRating} from '../backend/api/src/season-match-rating-state.js';
const policy={method:'opponent_pairwise_placement_candidate_v1',kBase:20,kBonus:40,kDecay:.1,denominator:400,provisionalMatches:2};
const sha='a'.repeat(64),performance='b'.repeat(64),now=1800000000;
const round=(roundKey,ids)=>({roundKey,finishOrder:ids.map((id,i)=>({tmidNumber:id,franchiseKey:[1,2,5].includes(id)?'home':'away',position:i+1,finished:true,dnf:false}))});
const candidate=(id='m1',eventId=1,startedAt=now+100,rounds=[round('r1',[1,3,2,4]),round('r2',[5,3,1,4])])=>({schema:'zenith.match-rating-placement-candidate.v1',leagueId:'Zenith',seasonId:'s1',matchId:id,eventId,sourceId:'p'+eventId,sourceResultSha256:sha,homeTeamKey:'home',awayTeamKey:'away',startedAt,closedAt:startedAt+10,competitiveCreditAllowed:false,rounds});
const opening=ids=>ids.map(tmidNumber=>({tmidNumber,rating:1000,matchesPlayed:0}));
const plan=(input=candidate(),states=opening([1,2,3,4,5]))=>planMatchPlacementCandidate(policy,states,input);
test('actual participants alone receive one sample, opponents not teammates, repeats normalized',()=>{
 const r=plan();
 assert.equal(r.updates.length,5);assert.equal(r.competitiveCreditAllowed,false);assert.equal(r.officialRatingChanged,false);
 const get=id=>r.updates.find(p=>p.tmidNumber===id);
 assert.deepEqual([get(1).roundsPlayed,get(2).roundsPlayed,get(5).roundsPlayed],[2,1,1]);
 for(const u of r.updates){assert.equal(u.newMatchesPlayed,1);assert.equal(u.comparisons,u.roundsPlayed*2);}
 assert.ok(get(5).newRating>1000);assert.ok(get(4).newRating<1000);
 assert.throws(()=>plan(candidate(),opening([1,2,3,4,5,6])),/invalid_match_rating_prior/);
 const repeated=candidate('m1',1,now+100,Array.from({length:10},(_,i)=>round('r'+i,[1,3,2,4])));
 const once=plan(candidate('m1',1,now+100,[round('r1',[1,3,2,4])]),opening([1,2,3,4]));
 const ten=plan(repeated,opening([1,2,3,4]));
 assert.deepEqual(ten.updates.map(u=>u.newRating),once.updates.map(u=>u.newRating));
});
test('ties, DNF, unknown finish, duplicate round, side switching and proxy cannot become a placement candidate',()=>{
 const bad=fn=>{const input=candidate();fn(input);assert.throws(()=>plan(input),/match_placement_candidate_unconfirmed/);};
 bad(x=>x.rounds[0].finishOrder[0].position=2);
 bad(x=>x.rounds[0].finishOrder[0].dnf=true);
 bad(x=>delete x.rounds[0].finishOrder[0].finished);
 bad(x=>x.rounds[0].finishOrder.pop());
 bad(x=>x.rounds[1].roundKey=x.rounds[0].roundKey);
 bad(x=>x.rounds[1].finishOrder[1].franchiseKey='home');
 bad(x=>x.schema='zenith.match-rating-observation.v1');
 bad(x=>x.competitiveCreditAllowed=true);
});
function fixture(){
 const s=new DatabaseSync(':memory:');
 // Minimal prerequisite schema with actual field names from migrations
 // 0041/0079/0127. The full migration sequence is also validated in CI.
 s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE seasons(league_id TEXT,season_id TEXT,status TEXT,ends_at INTEGER,PRIMARY KEY(league_id,season_id));
 CREATE TABLE league_admins(league_id TEXT,tmid_number INTEGER,status TEXT);
 CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE season_rating_opening_policies(league_id TEXT,season_id TEXT,revision INTEGER,PRIMARY KEY(league_id,season_id,revision));
 CREATE TABLE season_rating_seeds(league_id TEXT,season_id TEXT,tmid_number INTEGER,rating INTEGER,matches_played INTEGER,recorded_at INTEGER,PRIMARY KEY(league_id,season_id,tmid_number));
 CREATE TABLE matches(league_id TEXT,match_id TEXT,PRIMARY KEY(league_id,match_id));
 CREATE TABLE league_competition_events(event_id INTEGER PRIMARY KEY,league_id TEXT,season_id TEXT,match_id TEXT,scope_origin TEXT,source_kind TEXT,source_id TEXT,scheduled_start_at INTEGER,source_recorded_at INTEGER);
 CREATE TABLE match_publications(league_id TEXT,match_id TEXT,publication_id TEXT,result_sha256 TEXT,publication_method TEXT,verifier_status TEXT,published_at INTEGER);
 CREATE TABLE current_match_result_replacements(event_id INTEGER);
 CREATE TABLE current_competition_correction_holds(league_id TEXT,target_kind TEXT,target_id TEXT);
 CREATE TABLE salary_marker(tmid_number INTEGER,salary INTEGER);
 CREATE TABLE scrim_marker(tmid_number INTEGER,scrims INTEGER);
 INSERT INTO seasons VALUES('Zenith','s1','active',${now+10000});INSERT INTO league_admins VALUES('Zenith',1,'active');
 INSERT INTO season_rating_opening_policies VALUES('Zenith','s1',1);
 INSERT INTO salary_marker VALUES(1,100);INSERT INTO scrim_marker VALUES(1,7);`);
 for(let i=1;i<=6;i++){s.prepare("INSERT INTO player_records VALUES('Zenith',?)").run(i);s.prepare("INSERT INTO season_rating_seeds VALUES('Zenith','s1',?,1000,0,?)").run(i,now);}
 s.exec(readFileSync(new URL('../backend/api/migrations/0137_season_match_rating_applications.sql',import.meta.url),'utf8'));
 const addSource=(input,method='normal',kind='publication')=>{
  s.prepare("INSERT INTO matches VALUES('Zenith',?)").run(input.matchId);
  s.prepare("INSERT INTO league_competition_events VALUES(?,'Zenith','s1',?,'at_source',?,?,?,?)").run(input.eventId,input.matchId,kind,input.sourceId,input.startedAt,input.closedAt+1);
  s.prepare("INSERT INTO match_publications VALUES('Zenith',?,?,?,?,?,?)").run(input.matchId,input.sourceId,sha,method,'pass',input.closedAt+1);
 };
 const approve=()=>s.prepare("INSERT INTO season_match_rating_policies VALUES('Zenith','s1',1,1,?,2,1,'Synthetic fixture',?)").run(JSON.stringify(policy),now+1);
 const insert=p=>s.prepare("INSERT INTO season_match_rating_applications VALUES(?,?,?,?,1,?,?,?,?,?,?,?)").run(p.leagueId,p.seasonId,p.matchId,p.eventId,p.sourceId,p.sourceResultSha256,performance,p.startedAt,p.closedAt,p.closedAt+2,JSON.stringify(p.updates));
 const db={prepare:sql=>({bind:(...params)=>({first:async()=>s.prepare(sql).get(...params)??null})})};
 const read=id=>readSeasonMatchRating(db,{leagueId:'Zenith',seasonId:'s1',tmidNumber:id});
 const counts=()=>[s.prepare('SELECT count(*) n FROM season_match_rating_applications').get().n,s.prepare('SELECT count(*) n FROM season_match_rating_entries').get().n];
 const unlockTest=()=>{s.exec('DROP TRIGGER season_match_rating_policy_uncommissioned; DROP TRIGGER season_match_rating_uncommissioned;');approve();};
 return {s,addSource,approve,insert,read,counts,unlockTest};
}
test('unconditional locks prevent policy or application insert; opening baseline is not coverage',async()=>{
 const f=fixture();try{
  const p=plan();f.addSource(candidate());
  assert.throws(f.approve,/season_match_rating_policy_uncommissioned/);
  f.s.exec('DROP TRIGGER season_match_rating_policy_uncommissioned');f.approve();
  assert.throws(()=>f.insert(p),/season_match_rating_uncommissioned/);
  assert.deepEqual(f.counts(),[0,0]);
  const state=await f.read(1);assert.equal(state.status,'opening_baseline_only');assert.equal(state.coverageComplete,false);assert.equal(state.liveRatingApplicationAvailable,false);
  assert.equal((await f.read(10)).status,'uninitialized');
 }finally{f.s.close();}
});
test('disposable unlocked fixture applies one atomic row per racer, preserves independent salary and scrim stores',async()=>{
 const f=fixture();try{
  f.unlockTest();f.addSource(candidate());const p=plan();f.insert(p);
  assert.deepEqual(f.counts(),[1,5]);assert.throws(()=>f.insert(p));
  const state=await f.read(5);assert.equal(state.status,'staged_history');assert.equal(state.entry.matchesPlayed,1);
  assert.equal((await f.read(6)).status,'opening_baseline_only');
  assert.equal(f.s.prepare('SELECT salary FROM salary_marker').get().salary,100);
  assert.equal(f.s.prepare('SELECT scrims FROM scrim_marker').get().scrims,7);
  assert.throws(()=>f.s.exec("UPDATE season_match_rating_entries SET rating=1"),/immutable/);
  assert.throws(()=>f.s.exec("DELETE FROM season_match_rating_applications"),/immutable/);
  const second=candidate('m2',2,now+200,[round('r3',[1,3,2,4])]);f.addSource(second);
  const rows=f.s.prepare("SELECT tmid_number AS tmidNumber,rating,matches_played AS matchesPlayed FROM current_season_match_rating WHERE tmid_number IN(1,2,3,4)").all();
  assert.throws(()=>f.insert(plan(second,opening([1,2,3,4]))),/prior_changed/);
  const next=plan(second,rows);f.insert(next);assert.deepEqual(f.counts(),[2,9]);
  assert.equal((await f.read(1)).entry.matchesPlayed,2);assert.equal((await f.read(1)).entry.provisional,false);
 }finally{f.s.close();}
});
test('duplicate participants, wrong source, non-normal result, missing seed and overlapped prior roll back',()=>{
 const f=fixture();try{
  f.unlockTest();f.addSource(candidate());const p=plan();
  assert.throws(()=>f.insert({...p,sourceResultSha256:'c'.repeat(64)}),/context_changed/);
  assert.throws(()=>f.insert({...p,updates:[...p.updates,p.updates[0]]}),/prior_changed/);
  assert.throws(()=>f.insert({...p,updates:p.updates.map((u,i)=>i===0?{...u,tmidNumber:7}:u)}),/prior_changed/);
  assert.deepEqual(f.counts(),[0,0]);
  f.insert(p);
  const second=candidate('m2',2,now+105,[round('r3',[1,3,2,4])]);f.addSource(second);
  const rows=f.s.prepare("SELECT tmid_number AS tmidNumber,rating,matches_played AS matchesPlayed FROM current_season_match_rating WHERE tmid_number IN(1,2,3,4)").all();
  assert.throws(()=>f.insert(plan(second,rows)),/prior_changed/);
  const third=candidate('m3',3,now+300,[round('r4',[1,3,2,4])]);f.addSource(third,'administrative_push');
  assert.throws(()=>f.insert(plan(third,rows)),/context_changed/);
  const fourth=candidate('m4',4,now+400,[round('r5',[1,3,2,4])]);f.addSource(fourth,'normal','ncp');
  assert.throws(()=>f.insert(plan(fourth,rows)),/context_changed/);
  assert.deepEqual(f.counts(),[1,5]);
 }finally{f.s.close();}
});
test('correction hold or replacement fences the entire season, future application blocked',async()=>{
 for(const reason of ['hold','replacement','competing_event']){
  const f=fixture();try{
   f.unlockTest();f.addSource(candidate());f.insert(plan());
   if(reason==='hold')f.s.exec("INSERT INTO current_competition_correction_holds VALUES('Zenith','match','m1')");
   else if(reason==='replacement') f.s.exec("INSERT INTO current_match_result_replacements VALUES(1)");
   else f.s.exec("INSERT INTO league_competition_events VALUES(99,'Zenith','s1','m1','at_source','ncp','ncp1',1,1)");
   assert.equal((await f.read(6)).status,'stale_history');assert.equal((await f.read(1)).entry,null);
   const second=candidate('m2',2,now+200,[round('r3',[1,3,2,4])]);f.addSource(second);
   const rows=f.s.prepare("SELECT tmid_number AS tmidNumber,rating,matches_played AS matchesPlayed FROM current_season_match_rating WHERE tmid_number IN(1,2,3,4)").all();
   assert.throws(()=>f.insert(plan(second,rows)),/context_changed/);
   assert.deepEqual(f.counts(),[1,5]);
  }finally{f.s.close();}
 }
});
