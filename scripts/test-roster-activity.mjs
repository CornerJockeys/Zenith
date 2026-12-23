import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {projectRosterActivity,recordRosterActivity} from '../backend/api/src/roster-activity.js';
import {handleRosterActivityRequest} from '../backend/api/src/activity-roster-activity.js';
import {normalizeInactiveRosterPolicy} from '../backend/api/src/roster-management-policy.js';
const day=1797868800; // Synthetic December 2026 fixture.
const player=(n,slotKey)=>({membershipId:'m'+n,tmidNumber:n,accountId:'a'+n,name:'Player '+n,slotKey});
const roster={schema:'zenith.season-division-roster.v1',groups:[{division:'ML',franchiseKey:'home',slots:['A','B','C'].map((slotKey,i)=>({slotKey,membershipId:'m'+(i+1)})),players:[player(1,'A'),player(2,'B'),player(3,'C')],substituteSlots:[],substitutePlayers:[]},{division:'ML',franchiseKey:'away',slots:[{slotKey:'A',membershipId:'m4'}],players:[player(4,'A')]}]};
const scope={leagueId:'Z',seasonId:'s',division:'ML',franchiseKey:'home',actorTmidNumber:5};
const policy={divisions:['ML'],rosterSize:3,rosterManagement:{inactiveRoster:{activationEndsAt:day+100}},slotInheritance:{usage:'inherit_slot',eligibility:'recalculate'},eligibility:{method:'reviewed_window',timezone:'America/New_York',warningDays:7},salaryCap:{divisions:{ML:{enforcement:'roster_transactions',cap:500,activeTreatment:'count_designated',substituteTreatment:'exempt',substituteAllowance:null,displacedTreatment:'exempt'}}}};
function fixture(){
 const s=new DatabaseSync(':memory:');
 s.exec(`CREATE TABLE seasons(league_id,season_id,status,ends_at,PRIMARY KEY(league_id,season_id));
 CREATE TABLE franchises(league_id,franchise_key,status);
 CREATE TABLE player_records(league_id,tmid_number,tm_account_id,membership_status,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE season_roster_memberships(membership_id PRIMARY KEY,league_id,season_id,franchise_key,tmid_number,status,role_key,joined_at,left_at);
 CREATE TABLE franchise_staff_assignments(league_id,franchise_key,tmid_number,position,status,starts_at,ends_at);
 CREATE TABLE season_registrations(league_id,season_id,tmid_number,status);
 CREATE TABLE verification_config_generations(league_id PRIMARY KEY,generation);
 CREATE TABLE matches(league_id,match_id,season_id,status,schedule_version,scheduled_start_at,verification_input_revision);
 CREATE TABLE league_competition_events(league_id,match_id,season_id,scope_origin,scheduled_start_at);
 CREATE TABLE competition_match_lineups(league_id,match_id,season_id,schedule_version);
 CREATE TABLE competition_eligibility_reviews(league_id,season_id,division,franchise_key,slot_key,epoch_revision,effective_at,policy_revision,roster_revision,reviewed_tmid_number,decision,eligible_from,eligible_through);
 CREATE TABLE competition_suspensions(league_id,suspension_id,tmid_number,scope,starts_at,ends_at);
 CREATE TABLE competition_suspension_releases(league_id,suspension_id,released_at);
 CREATE TABLE competition_suspension_match_terms(league_id,suspension_id,required_matches);
 CREATE TABLE competition_suspension_match_credits(league_id,suspension_id,recorded_at);
 CREATE TABLE season_calendar_revisions(league_id,season_id,revision);
 CREATE TABLE weekly_salary_snapshots(league_id,season_id,calendar_revision,week_key,created_at,week_starts_at,week_ends_at,PRIMARY KEY(league_id,season_id,calendar_revision,week_key));
 CREATE TABLE weekly_salary_snapshot_entries(league_id,season_id,calendar_revision,week_key,tmid_number,salary_revision);
 CREATE TABLE player_salary_history(league_id,season_id,tmid_number,revision,salary_half_units);
 `);
 const migrate=n=>s.exec(readFileSync(new URL('../backend/api/migrations/'+n,import.meta.url),'utf8'));
 migrate('0043_season_competition_policy.sql');
 s.prepare("INSERT INTO seasons VALUES('Z','s','active',?)").run(day+1000);
 s.exec("INSERT INTO franchises VALUES('Z','home','active'),('Z','away','active'); INSERT INTO franchise_staff_assignments VALUES('Z','home',5,'gm','active',1,NULL),('Z','home',6,'captain','active',1,NULL);");
 for(let n=1;n<=6;n++){
  s.prepare("INSERT INTO player_records VALUES('Z',?,?,'active')").run(n,'a'+n);
  if(n<=4){s.prepare("INSERT INTO season_roster_memberships VALUES(?,'Z','s',?,?,'active','player',1,NULL)").run('m'+n,n===4?'away':'home',n);s.prepare("INSERT INTO season_registrations VALUES('Z','s',?,'active')").run(n);}
 }
 s.exec("ALTER TABLE player_records ADD COLUMN discord_user_id; ALTER TABLE player_records ADD COLUMN discord_name; ALTER TABLE player_records ADD COLUMN tm_name; ALTER TABLE player_records ADD COLUMN tmio_url; ALTER TABLE player_records ADD COLUMN created_at; ALTER TABLE player_records ADD COLUMN updated_at; UPDATE player_records SET discord_user_id='10000'||CAST(tmid_number AS INTEGER),tm_name='Player '||CAST(tmid_number AS INTEGER);");
 s.prepare("INSERT INTO season_competition_policies VALUES('Z','s',1,?,?,5,'initial',?)").run(day-100,JSON.stringify(policy),day-100);
 s.prepare("INSERT INTO season_division_rosters VALUES('Z','s',1,?,1,?,5,'initial',?)").run(day-90,JSON.stringify(roster),day-90);
 s.prepare("INSERT INTO competition_eligibility_reviews VALUES('Z','s','ML','home','A',1,?,1,1,1,'window','2026-12-01','2026-12-31')").run(day-80);
 s.prepare("INSERT INTO season_calendar_revisions VALUES('Z','s',1)").run();
 s.prepare("INSERT INTO weekly_salary_snapshots VALUES('Z','s',1,'w',?,?,?)").run(day-100,day-100,day+1000);
 for(let n=1;n<=4;n++){s.prepare("INSERT INTO weekly_salary_snapshot_entries VALUES('Z','s',1,'w',?,1)").run(n);s.prepare("INSERT INTO player_salary_history VALUES('Z','s',?,1,200)").run(n);}
 migrate('0074_roster_salary_cap_guard.sql');migrate('0136_voluntary_roster_activity.sql');
 const db={prepare:sql=>({bind:(...a)=>({first:async()=>s.prepare(sql).get(...a)??null,all:async()=>({results:s.prepare(sql).all(...a)}),run:async()=>({meta:{changes:s.prepare(sql).run(...a).changes}})})})};
 const current=()=>s.prepare("SELECT * FROM season_division_rosters ORDER BY revision DESC LIMIT 1").get();
 const generation=()=>s.prepare("SELECT generation FROM verification_config_generations WHERE league_id='Z'").get().generation;
 const move=(action,now,extra={},sc={})=>recordRosterActivity(db,{...scope,...sc,input:{requestId:'tx-'+now,action,tmidNumber:1,confirm:true,expectedPolicyRevision:1,expectedRosterRevision:current().revision,expectedGeneration:generation(),reason:'test',...extra}},{now});
 return {s,db,move,current,generation};
}
test('projection preserves affiliation and other groups, original slot vacancy and exact return',()=>{
 assert.deepEqual(normalizeInactiveRosterPolicy({activationEndsAt:day+100}),policy.rosterManagement.inactiveRoster);
 assert.throws(()=>normalizeInactiveRosterPolicy({activationEndsAt:null}),/invalid_inactive_roster_policy/);
 const d=projectRosterActivity(roster,{...scope,tmidNumber:1,action:'deactivate'});
 assert.equal(d.next.groups[0].slots[0].membershipId,null);
 assert.deepEqual(d.next.groups[0].inactivePlayers,[player(1,'A')]);
 assert.deepEqual(d.next.groups[1],roster.groups[1]);
 assert.equal(roster.groups[0].players.length,3);
 assert.throws(()=>projectRosterActivity(d.next,{...scope,tmidNumber:2,action:'activate'}),/roster_activity_player_unconfirmed/);
 const a=projectRosterActivity(d.next,{...scope,tmidNumber:1,action:'activate'});
 assert.deepEqual(a.next.groups[0].players,roster.groups[0].players);
});
test('atomic same-slot reactivation, salary accounting and role/cutoff/lineup guards',async()=>{
 const f=fixture();try{
  await assert.rejects(f.move('deactivate',day,{},{actorTmidNumber:6}),/roster_activity_authority_required/);
  await assert.rejects(f.move('deactivate',day,{expectedGeneration:0}),/roster_activity_context_changed/);
  const expectedGeneration=f.generation();
  const original=await f.move('deactivate',day);
  assert.deepEqual(await f.move('deactivate',day+1,{requestId:'tx-'+day,expectedRosterRevision:1,expectedGeneration}),original);
  await assert.rejects(f.move('deactivate',day+1,{requestId:'tx-'+day,expectedRosterRevision:1,expectedGeneration,reason:'different'}),/roster_activity_request_conflict/);
  let g=JSON.parse(f.current().roster_json).groups[0];
  assert.equal(g.players.length,2);assert.deepEqual(g.inactivePlayers,[player(1,'A')]);
  assert.equal(f.s.prepare("SELECT status FROM season_roster_memberships WHERE membership_id='m1'").get().status,'active');
  assert.equal(f.s.prepare("SELECT mode FROM roster_salary_cap_checks WHERE roster_revision=2 AND franchise_key='home'").get().mode,'non_increasing');
  f.s.exec("INSERT INTO matches VALUES('Z','locked','s','scheduled',1,"+(day+500)+",0); INSERT INTO competition_match_lineups VALUES('Z','locked','s',1);");
  await assert.rejects(f.move('activate',day+1),/roster_activity_lineup_locked/);
  f.s.exec("DELETE FROM competition_match_lineups; DELETE FROM weekly_salary_snapshot_entries WHERE tmid_number=1;");
  await assert.rejects(f.move('activate',day+2),/salary_cap_salary_missing/);
  assert.equal(f.current().revision,2);assert.equal(f.s.prepare('SELECT count(*) n FROM competition_roster_activity_transactions').get().n,1);
  f.s.exec("INSERT INTO weekly_salary_snapshot_entries VALUES('Z','s',1,'w',1,1); UPDATE player_salary_history SET salary_half_units=2000 WHERE tmid_number=1;");
  await assert.rejects(f.move('activate',day+3),/salary_cap_exceeded/);
  f.s.exec("UPDATE player_salary_history SET salary_half_units=200 WHERE tmid_number=1; UPDATE competition_eligibility_reviews SET eligible_through='2026-12-01';");
  await assert.rejects(f.move('activate',day+3),/roster_activity_eligibility_unconfirmed/);
  f.s.exec("UPDATE competition_eligibility_reviews SET eligible_through='2026-12-31'; INSERT INTO competition_suspensions VALUES('Z','susp',1,'official',1,NULL)");
  await assert.rejects(f.move('activate',day+3),/roster_activity_eligibility_unconfirmed/);
  f.s.exec("DELETE FROM competition_suspensions; UPDATE season_registrations SET status='withdrawn' WHERE tmid_number=1");
  await assert.rejects(f.move('activate',day+3),/roster_activity_registration_required/);
  f.s.exec("UPDATE season_registrations SET status='active' WHERE tmid_number=1");
  assert.equal(f.current().revision,2);
  await f.move('activate',day+3);
  g=JSON.parse(f.current().roster_json).groups[0];
  assert.deepEqual(g.players,roster.groups[0].players);assert.deepEqual(g.inactivePlayers,[]);
  assert.equal(f.s.prepare("SELECT main_half_units FROM roster_salary_cap_checks WHERE roster_revision=3 AND franchise_key='home'").get().main_half_units,600);
  await f.move('deactivate',day+4);
  await assert.rejects(f.move('activate',day+100),/roster_activity_cutoff_closed/);
  const bad=JSON.parse(f.current().roster_json);bad.groups[0].inactivePlayers=[];
  assert.throws(()=>f.s.prepare("INSERT INTO season_division_rosters VALUES('Z','s',5,?,1,?,5,'bypass',?)").run(day+110,JSON.stringify(bad),day+110),/roster_activity_transaction_required/);
 }finally{f.s.close()}
});

test('Activity route authorizes exact GM/AGM franchise, projects no private identities, and commits/retries through the journal',async()=>{
 const f=fixture();try{
 const route=(user='100005',method='GET',body=null,query='seasonId=s&franchiseKey=home',now=day)=>{
  const url=new URL('https://zenith.example/api/activity/roster-activity?'+query);
  const req=new Request(url,{method,...(body!==null?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  return handleRosterActivityRequest(req,url,f.db,'Z',user,{now});
 };
 for(const [user,query] of [['100006','seasonId=s&franchiseKey=home'],['100005','seasonId=s&franchiseKey=away'],['100001','seasonId=s&franchiseKey=home']]){
  assert.equal((await route(user,'GET',null,query)).status,403);
 }
 assert.equal((await route('100005','GET',null,'seasonId=s&franchiseKey=home&franchiseKey=away')).status,400);
 const read=await route();assert.equal(read.status,200);assert.equal(read.headers.get('Cache-Control'),'no-store');
 const data=await read.json();assert.equal(data.groups.length,1);assert.deepEqual(data.groups[0].players.map(p=>p.tmidNumber),[1,2,3]);
 assert.equal(data.groups[0].players[0].canRequest,true);assert.equal(data.groups[0].players[0].action,'deactivate');
 assert.doesNotMatch(JSON.stringify(data),/accountId|membershipId|discordUserId|Player 4/);
 const body={division:'ML',requestId:'route-1',action:'deactivate',tmidNumber:1,confirm:true,expectedPolicyRevision:data.policyRevision,expectedRosterRevision:data.rosterRevision,expectedGeneration:data.generation,reason:'voluntary move'};
 assert.equal((await route('100006','POST',body)).status,403);
 assert.equal((await route('100005','POST',{...body,actorTmidNumber:5})).status,400);
 assert.equal((await route('100005','POST',{...body,confirm:false})).status,400);
 assert.equal((await route('100005','POST',{...body,tmidNumber:4})).status,409);
 assert.equal(f.current().revision,1);
 const committed=await route('100005','POST',body);assert.equal(committed.status,200);assert.equal((await committed.json()).rosterRevision,2);
 const retry=await route('100005','POST',body,'seasonId=s&franchiseKey=home',day+1);assert.equal(retry.status,200);assert.equal(f.current().revision,2);
 const state=await (await route('100005','GET',null,'seasonId=s&franchiseKey=home',day+1)).json();
 assert.equal(state.groups[0].players.find(p=>p.tmidNumber===1).designation,'inactive');
 assert.equal(state.groups[0].players.find(p=>p.tmidNumber===1).canRequest,true);
 const active={...body,requestId:'route-2',action:'activate',expectedRosterRevision:state.rosterRevision,expectedGeneration:state.generation};
 f.s.exec("DELETE FROM weekly_salary_snapshot_entries WHERE tmid_number=1");
 const blocked=await route('100005','POST',active,'seasonId=s&franchiseKey=home',day+2);assert.equal(blocked.status,409);assert.equal((await blocked.json()).error,'salary_cap_salary_missing');assert.equal(f.current().revision,2);
 f.s.exec("UPDATE franchise_staff_assignments SET position='agm' WHERE tmid_number=5; INSERT INTO weekly_salary_snapshot_entries VALUES('Z','s',1,'w',1,1)");
 assert.equal((await route('100005','POST',active,'seasonId=s&franchiseKey=home',day+3)).status,200);
 f.s.exec("UPDATE player_records SET membership_status='inactive' WHERE tmid_number=5");
 assert.equal((await route()).status,403);
 }finally{f.s.close()}
});
