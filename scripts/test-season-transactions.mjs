import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {readTransactionWindow,recordTransactionWindow,readPlayerTransactions,recordPlayerTransaction,projectPlayerTransaction} from '../backend/api/src/season-transactions.js';
import {schedulingWindow} from '../backend/api/src/scheduling/windows.js';
const now=Date.parse('2026-12-20T17:00:00Z')/1000;
const scope={leagueId:'Z',seasonId:'s',franchiseKey:'home',actorTmidNumber:5};
const player=(n,slotKey)=>({membershipId:'m'+n,tmidNumber:n,accountId:'a'+n,name:'Player '+n,slotKey});
function fixture(){
 const s=new DatabaseSync(':memory:');
 s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE seasons(league_id,season_id,status,ends_at,PRIMARY KEY(league_id,season_id));
 CREATE TABLE franchises(league_id,franchise_key,status,PRIMARY KEY(league_id,franchise_key));
 CREATE TABLE league_admins(league_id,tmid_number,status);
 CREATE TABLE player_records(league_id,tmid_number,tm_account_id,membership_status,tm_name,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE season_roster_memberships(membership_id PRIMARY KEY,league_id,season_id,franchise_key,tmid_number,role_key,status,joined_at,left_at,assigned_by_tmid_number,reason,created_at,updated_at);
 CREATE TABLE franchise_staff_assignments(league_id,franchise_key,tmid_number,position,status,starts_at,ends_at);
 CREATE TABLE season_registrations(league_id,season_id,tmid_number,status);
 CREATE TABLE verification_config_generations(league_id PRIMARY KEY,generation);
 CREATE TABLE matches(league_id,match_id,season_id,status,schedule_version,scheduled_start_at,verification_input_revision);
 CREATE TABLE league_competition_events(league_id,match_id,season_id,scope_origin,scheduled_start_at);
 CREATE TABLE competition_match_lineups(league_id,match_id,season_id,schedule_version);
 CREATE TABLE competition_suspensions(league_id,suspension_id,tmid_number,scope,starts_at,ends_at);
 CREATE TABLE competition_suspension_releases(league_id,suspension_id,released_at);
 CREATE TABLE competition_suspension_match_terms(league_id,suspension_id,required_matches);
 CREATE TABLE competition_suspension_match_credits(league_id,suspension_id,recorded_at);
 CREATE TABLE season_calendar_revisions(league_id,season_id,revision);
 CREATE TABLE weekly_salary_snapshots(league_id,season_id,calendar_revision,week_key,created_at,week_starts_at,week_ends_at,PRIMARY KEY(league_id,season_id,calendar_revision,week_key));
 CREATE TABLE weekly_salary_snapshot_entries(league_id,season_id,calendar_revision,week_key,tmid_number,salary_revision);
 CREATE TABLE player_salary_history(league_id,season_id,tmid_number,revision,salary_half_units);
 INSERT INTO seasons VALUES('Z','s','active',NULL);
 INSERT INTO franchises VALUES('Z','home','active');
 INSERT INTO league_admins VALUES('Z',6,'active');
 INSERT INTO franchise_staff_assignments VALUES('Z','home',5,'gm','active',1,NULL);
 INSERT INTO season_calendar_revisions VALUES('Z','s',1);
 `);
 for(let n=1;n<=6;n++){
  s.prepare("INSERT INTO player_records VALUES('Z',?,?, 'active',?)").run(n,'a'+n,'Player '+n);
  s.prepare("INSERT INTO season_registrations VALUES('Z','s',?,'active')").run(n);
 }
 s.exec("INSERT INTO season_roster_memberships VALUES('m1','Z','s','home',1,'player','active',1,NULL,6,'initial',1,1)");
 const migrate=n=>s.exec(readFileSync(new URL('../backend/api/migrations/'+n,import.meta.url),'utf8'));
 migrate('0043_season_competition_policy.sql');
 const policy={divisions:['ML'],salaryCap:{divisions:{ML:{cap:500,activeTreatment:'count_designated',substituteTreatment:'exempt',substituteAllowance:null,displacedTreatment:'exempt',enforcement:'roster_transactions'}}}};
 const roster={schema:'zenith.season-division-roster.v1',groups:[{division:'ML',franchiseKey:'home',slots:[{slotKey:'A',membershipId:'m1'},{slotKey:'B',membershipId:null}],players:[player(1,'A')]}]};
 s.prepare("INSERT INTO season_competition_policies VALUES('Z','s',1,?,?,6,'initial',?)").run(now-100,JSON.stringify(policy),now-100);
 s.prepare("INSERT INTO season_division_rosters VALUES('Z','s',1,?,1,?,6,'initial',?)").run(now-90,JSON.stringify(roster),now-90);
 s.prepare("INSERT INTO weekly_salary_snapshots VALUES('Z','s',1,'w',?,?,?)").run(now-80,now-80,now+1000);
 for(const n of [1,2,3]){
  s.prepare("INSERT INTO weekly_salary_snapshot_entries VALUES('Z','s',1,'w',?,1)").run(n);
  s.prepare("INSERT INTO player_salary_history VALUES('Z','s',?,1,?)").run(n,n===3?900:200);
 }
 migrate('0074_roster_salary_cap_guard.sql');migrate('0136_voluntary_roster_activity.sql');migrate('0140_season_transactions.sql');
 const db={prepare:sql=>({bind:(...a)=>({first:async()=>s.prepare(sql).get(...a)??null,all:async()=>({results:s.prepare(sql).all(...a)}),run:async()=>({meta:{changes:s.prepare(sql).run(...a).changes}}),execute:()=>s.prepare(sql).run(...a)})}),batch:async statements=>{s.exec('BEGIN');try{const r=statements.map(x=>x.execute());s.exec('COMMIT');return r;}catch(e){s.exec('ROLLBACK');throw e;}}};
 const window=()=>recordTransactionWindow(db,{leagueId:'Z',seasonId:'s',actorTmidNumber:6,input:{confirm:true,expectedRevision:0,action:'schedule',startLocal:'2026-12-20T09:00',endLocal:'2026-12-20T18:00'}},{now});
 const input=async(action='sign',tmidNumber=2,slotKey='B')=>{const d=await readPlayerTransactions(db,scope,{now});return {requestId:crypto.randomUUID(),action,tmidNumber,slotKey,division:'ML',confirm:true,reason:'test',expectedPolicyRevision:d.policyRevision,expectedRosterRevision:d.rosterRevision,expectedWindowRevision:d.window.revision,expectedGeneration:d.generation};};
 return {s,db,window,input};
}
test('calendar shows upcoming week during league and team byes',()=>{
 const cal={revision:1,weeks:[{key:'bye',kind:'bye',startsAt:10,endsAt:20},{key:'w2',kind:'regular',startsAt:20,endsAt:30,deadlineAt:28}],divisions:[]};
 const m={stage:'regular',round_key:'w2',division:'ML',home_team_key:'a',away_team_key:'b',status:'unscheduled'};
 assert.equal(schedulingWindow(m,cal,null,15).byeNotice.upcomingWeek,'w2');
 assert.equal(schedulingWindow(m,cal,null,20).byeNotice,null);
 cal.weeks[0]={key:'w1',kind:'regular',startsAt:10,endsAt:20};
 cal.divisions=[{key:'ML',weeklyQuotas:{w1:{default:1,overrides:{a:0}}}}];
 assert.deepEqual(schedulingWindow(m,cal,null,15).byeNotice.teamByes,['a']);
});
test('window, cap, authorization, atomic signing and release',async()=>{
 const f=fixture();try{
  assert.equal((await readTransactionWindow(f.db,'Z','s',now)).open,false);
  await assert.rejects(recordPlayerTransaction(f.db,scope,{...await f.input(),expectedWindowRevision:1},{now}),/transaction_window_closed/);
  await f.window();
  await assert.rejects(readPlayerTransactions(f.db,{...scope,actorTmidNumber:1},{now}),/roster_activity_authority_required/);
  await assert.rejects(recordPlayerTransaction(f.db,scope,await f.input('sign',3),{now}),/salary_cap_exceeded/);
  await assert.rejects(recordPlayerTransaction(f.db,scope,await f.input('sign',4),{now}),/salary_cap_snapshot_required/);
  const input=await f.input(),receipt=await recordPlayerTransaction(f.db,scope,input,{now});
  assert.deepEqual(await recordPlayerTransaction(f.db,scope,input,{now}),receipt);
  assert.equal(f.s.prepare("SELECT count(*) n FROM season_player_transactions").get().n,1);
  assert.equal(f.s.prepare("SELECT status FROM season_roster_memberships WHERE tmid_number=2").get().status,'active');
  await assert.rejects(recordPlayerTransaction(f.db,scope,{...input,requestId:'stale'},{now:now+1}),/transaction_context_changed/);
  const release=await f.input('release',2,'B');
  await recordPlayerTransaction(f.db,scope,release,{now:now+1});
  assert.equal(f.s.prepare("SELECT status FROM season_roster_memberships WHERE tmid_number=2").get().status,'ended');
  await recordTransactionWindow(f.db,{leagueId:'Z',seasonId:'s',actorTmidNumber:6,input:{confirm:true,expectedRevision:1,action:'lock'}},{now:now+2});
  assert.equal((await readTransactionWindow(f.db,'Z','s',now+2)).open,false);
  assert.deepEqual(f.s.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{f.s.close();}
});
