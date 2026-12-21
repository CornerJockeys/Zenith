import {execFileSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {weeklyArchiveSchedule,processSeasonArchiveRequests,readSeasonArchiveRequest} from '../backend/api/src/season-archive-operations.js';
import {handleDiscordArchiveCommand} from '../backend/api/src/discord-archive-command.js';
import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID,LEAGUE_GUILD_ID} from '../backend/api/src/discord-platform.js';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const a={leagueId:'Zenith',seasonId:'s1',revision:1,actorTmidNumber:2};
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE player_records(league_id,tmid_number,discord_user_id,membership_status,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE league_admins(league_id,tmid_number,status);
 CREATE TABLE season_closing_records(league_id,season_id,revision,finalized_at,PRIMARY KEY(league_id,season_id,revision));
 CREATE TABLE season_archive_deliveries(league_id,season_id,revision,destination,manifest_sha256);
 INSERT INTO player_records VALUES('Zenith',2,'123456789012345678','active'),('Zenith',3,'123456789012345679','active');
 INSERT INTO league_admins VALUES('Zenith',2,'active');INSERT INTO season_closing_records VALUES('Zenith','s1',1,100);
 `);
 sql.exec(readFileSync(new URL('../backend/api/migrations/0131_season_archive_requests.sql',import.meta.url),'utf8'));
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:sql.prepare(q).run(...args)})};}};}};
 const env={ZENITH_COMPETITION_ENVIRONMENT:'production',SEASON_ARCHIVE_COMMAND_ENABLED:'true',SEASON_ARCHIVE_DELIVERY_ENABLED:'true',OPS_CONTROL_DB:db,RECORDINGS_BUCKET:{}};
 const insert=()=>sql.exec("INSERT INTO season_archive_requests(league_id,season_id,revision,requested_by_tmid_number,last_requested_by_tmid_number,requested_at,last_requested_at,status,next_attempt_at) VALUES('Zenith','s1',1,2,2,101,101,'pending',101)");
 return {sql,db,env,insert};
}
test('weekly schedule ET cutoff uses local date in standard and daylight time, not fixed UTC',()=>{
 for(const [before,after] of [['2026-12-21T16:59:00Z','2026-12-21T17:00:00Z'],['2026-07-06T15:59:00Z','2026-07-06T16:00:00Z']]){
  const b=weeklyArchiveSchedule({},Date.parse(before)/1000),s=weeklyArchiveSchedule({},Date.parse(after)/1000);
  assert.equal(b.nextDueDate,s.latestDueDate);assert.equal(s.enabled,false);assert.equal(s.available,false);
 }
 const s=weeklyArchiveSchedule({SEASON_WEEKLY_ARCHIVE_DAY_ET:'0',SEASON_WEEKLY_ARCHIVE_HOUR_ET:'18'},Date.parse('2026-12-20T23:00:00Z')/1000);
 assert.equal(s.latestDueDate,'2026-12-20');
 assert.throws(()=>weeklyArchiveSchedule({SEASON_WEEKLY_ARCHIVE_HOUR_ET:'24'}),/invalid/);
});
test('queue claim is leased, retries bounded, and completion requires both durable receipts',async()=>{
 const f=fixture();
 try{
  f.insert();
  const status=await readSeasonArchiveRequest(f.db,a);assert.equal(status.request.status,'pending');
  await assert.rejects(readSeasonArchiveRequest(f.db,{...a,actorTmidNumber:3}),/admin_required/);
  assert.equal((await processSeasonArchiveRequests({...f.env,SEASON_ARCHIVE_DELIVERY_ENABLED:'false'},'Zenith',{now:101})).status,'disabled');
  assert.equal((await processSeasonArchiveRequests(f.env,'Zenith',{now:101,finishClock:()=>101,deliver:async()=>{throw Error('network')}})).status,'retry');
  assert.equal((await processSeasonArchiveRequests(f.env,'Zenith',{now:102})).status,'idle');
  assert.equal((await processSeasonArchiveRequests(f.env,'Zenith',{now:401,finishClock:()=>401,deliver:async()=>({r2:'verified',github:'verified'})})).status,'retry');
  const r=await readSeasonArchiveRequest(f.db,a);assert.equal(r.request.attempts,2);
  const deliver=async()=>{f.sql.exec("INSERT INTO season_archive_deliveries VALUES('Zenith','s1',1,'r2','hash'),('Zenith','s1',1,'github','hash')");return {r2:'verified',github:'verified'};};
  assert.equal((await processSeasonArchiveRequests(f.env,'Zenith',{now:1001,finishClock:()=>1001,deliver})).status,'complete');
  assert.equal((await readSeasonArchiveRequest(f.db,a)).request.status,'complete');
  assert.throws(()=>f.sql.exec("UPDATE season_archive_requests SET status='pending',completed_at=NULL"),/conflict/);
 }finally{f.sql.close();}
});
test('an expired final lease becomes failed and cannot spin forever',async()=>{
 const f=fixture();try{f.insert();f.sql.exec("UPDATE season_archive_requests SET status='running',lease_token='x',lease_until=200,attempts=5");
  assert.equal((await processSeasonArchiveRequests(f.env,'Zenith',{now:201})).status,'idle');
  assert.equal((await readSeasonArchiveRequest(f.db,a)).request.status,'failed');
 }finally{f.sql.close();}
});
test('staff archive command is private, strict scope, confirmation required, no registration or publication on status',async()=>{
 const f=fixture();try{
  const base={type:2,application_id:DISCORD_APPLICATION_ID,guild_id:STAFF_GUILD_ID,member:{user:{id:'123456789012345678'}},data:{name:'archive',options:[{type:1,name:'status',options:[{type:3,name:'season',value:'s1'}]}]}};
  let requests=0,weeklyRequests=0;
  const run=async(i,e=f.env)=>(await handleDiscordArchiveCommand(i,e,'Zenith',{now:101,request:async()=>{requests++;return {status:'pending'};},requestWeekly:async(_e,a)=>{weeklyRequests++;assert.equal(a.dueDate,'2026-12-21');assert.equal(a.actorTmidNumber,2);assert.equal(a.requestId,'123456789012345690');return {status:'pending'};}})).json();
  let r=await run(base);assert.equal(r.data.flags,64);assert.match(r.data.content,/present/);assert.equal(requests,0);
  r=await run({...base,guild_id:LEAGUE_GUILD_ID});assert.match(r.data.content,/denied/);
  r=await run({...base,member:{user:{id:'123456789012345679'}}});assert.match(r.data.content,/denied/);
  r=await run(base,{...f.env,SEASON_ARCHIVE_COMMAND_ENABLED:'false'});assert.match(r.data.content,/not enabled/);
  const publish=structuredClone(base);publish.data.options[0].name='publish';
  r=await run(publish);assert.equal(requests,0);assert.match(r.data.content,/confirm/);
  publish.data.options[0].options.push({type:5,name:'confirm',value:true});r=await run(publish);assert.equal(requests,1);assert.match(r.data.content,/pending/);
  const weekly=structuredClone(base);weekly.data.options=[{type:1,name:'weekly-status'}];r=await run(weekly);assert.match(r.data.content,/Monday 12:00 Eastern/);assert.match(r.data.content,/not commissioned/);
  f.sql.exec("CREATE TABLE seasons(league_id,season_id,status,PRIMARY KEY(league_id,season_id)); INSERT INTO seasons VALUES('Zenith','s1','active')");
  f.sql.exec(readFileSync(new URL('../backend/api/migrations/0132_season_weekly_archive_snapshots.sql',import.meta.url),'utf8'));
  r=await run(weekly,{...f.env,SEASON_WEEKLY_ARCHIVE_ENABLED:'true',SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED:'true'});assert.match(r.data.content,/Draft captures: 0\/0/);assert.match(r.data.content,/Repository publication is not commissioned/);
  f.sql.exec(readFileSync(new URL('../backend/api/migrations/0133_season_weekly_archive_publications.sql',import.meta.url),'utf8'));
  r=await run(weekly,{...f.env,SEASON_WEEKLY_ARCHIVE_ENABLED:'true',SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED:'true',SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED:'true'});assert.match(r.data.content,/Repository publication: not_started/);
  const manual=structuredClone(base);manual.id='123456789012345690';manual.data.options=[{type:1,name:'weekly-publish',options:[{type:3,name:'season',value:'s1'},{type:3,name:'date',value:'2026-12-21'},{type:5,name:'confirm',value:false}]}];
  r=await run(manual);assert.match(r.data.content,/confirm/);assert.equal(weeklyRequests,0);
  manual.data.options[0].options[2].value=true;
  r=await run({...manual,guild_id:LEAGUE_GUILD_ID});assert.match(r.data.content,/denied/);assert.equal(weeklyRequests,0);
  manual.data.options[0].options[1].value='2026-02-31';r=await run(manual);assert.match(r.data.content,/confirm/);assert.equal(weeklyRequests,0);
  manual.data.options[0].options[1].value='2026-12-21';r=await run(manual);assert.equal(r.data.flags,64);assert.match(r.data.content,/Request recorded/);assert.equal(weeklyRequests,1);
  weekly.data.options[0].options=manual.data.options[0].options.slice(0,2);r=await run(weekly);assert.match(r.data.content,/Selected date: 2026-12-21/);assert.equal(weeklyRequests,1);
 }finally{f.sql.close();}
});

test('archive command definition is staged only for staff guild, with explicit confirmation',()=>{
 const v=JSON.parse(execFileSync(process.execPath,['scripts/register-beta-commands.mjs','--dry-run'],{encoding:'utf8'}));
 assert.equal(v.stagedStaffCommands.guildId,STAFF_GUILD_ID);
 assert.deepEqual(v.stagedStaffCommands.commands.map(x=>x.name),['archive']);
 assert.deepEqual(v.stagedStaffCommands.commands[0].options.map(x=>x.name),['status','publish','weekly-status','weekly-publish']);
 assert.ok(v.stagedStaffCommands.commands[0].options.find(x=>x.name==='publish').options.some(x=>x.name==='confirm'&&x.required===true&&x.type===5));
 assert.ok(v.guilds.every(g=>g.commands.every(x=>x.name!=='archive')));
});
