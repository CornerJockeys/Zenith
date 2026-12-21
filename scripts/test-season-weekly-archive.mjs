import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {processWeeklyArchiveCapture,readWeeklyArchiveStatus,weeklyArchiveScopes} from '../backend/api/src/season-weekly-archive.js';
import {processWeeklyArchivePublication,readWeeklyPublicationStatus,requestWeeklyArchivePublication} from '../backend/api/src/season-weekly-publication.js';
import {buildMatchStatisticsArchivePreview,buildReviewedScrimArchivePreview} from '../backend/api/src/competitive-archive-preview.js';
const monday=Date.parse('2026-12-21T17:00:00Z')/1000,leagueId='Zenith',seasonId='S1',dueDate='2026-12-21';
const a={leagueId,seasonId,dueDate};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE seasons(league_id,season_id,status,PRIMARY KEY(league_id,season_id)); INSERT INTO seasons VALUES('Zenith','S1','active')");
 sql.exec(readFileSync(new URL('../backend/api/migrations/0132_season_weekly_archive_snapshots.sql',import.meta.url),'utf8'));
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:sql.prepare(q).run(...args)})}}}}};
 const objects=new Map();let putCount=0,lost=false;
 const bucket={async get(k){const b=objects.get(k);return b?{size:b.length,arrayBuffer:async()=>b.slice().buffer}:null},async put(k,b,o){assert.equal(o.onlyIf.get('If-None-Match'),'*');putCount++;if(!objects.has(k))objects.set(k,b.slice());if(lost){lost=false;throw Error('lost acknowledgement')}}};
 const env={ZENITH_COMPETITION_ENVIRONMENT:'production',SEASON_WEEKLY_ARCHIVE_ENABLED:'true',SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED:'true',OPS_CONTROL_DB:db,RECORDINGS_BUCKET:bucket};
 const schedule=(_e,now)=>({weekdayEt:1,hourEt:12,minuteEt:0,timezone:'America/New_York',latestDueDate:now<monday?'2026-12-14':dueDate});
 const policy=async()=>({revision:1,policy:{divisions:['ML']}});
 const readMatch=async(_db,s)=>buildMatchStatisticsArchivePreview(s,{status:'ready',jobId:'job',generation:1,throughEventId:0,asOf:monday-300,data:{standings:{...s,schema:'zenith.standings.v1',complete:true,ranked:true,eventsCounted:0,rows:[]},statistics:{...s,schema:'zenith.competition-statistics.v1',sourceCoverageComplete:true,quality:'legacy_reported_unvalidated',validatedPerformance:false,eventsCounted:0,ncpExcluded:0,players:[],teams:[],playerFranchises:[],playerMaps:[],teamMaps:[]}}},[]);
 const readScrim=async(_db,s)=>buildReviewedScrimArchivePreview(s,[]);
 const tick=(now=monday,extra={},override={})=>processWeeklyArchiveCapture({...env,...override},leagueId,{now,finishClock:()=>now,schedule,policy,readMatch,readScrim,...extra});
 return {sql,db,env,objects,tick,puts:()=>putCount,lose:()=>{lost=true}};
}
test('weekly capture scopes are bounded and canonical, no division/season mixing',()=>{
 assert.equal(weeklyArchiveScopes(['ML','AL']).length,7);
 assert.equal(weeklyArchiveScopes(['ML','AL'])[0].scopeKey,'match:AL:regular');
 assert.throws(()=>weeklyArchiveScopes(['ML','ML']),/policy_unavailable/);
 assert.throws(()=>weeklyArchiveScopes([]),/policy_unavailable/);
});
test('weekly capture is double gated, ET day-bound, immutable and idempotent',async()=>{
 const f=fixture();try{
  assert.equal((await f.tick(monday,{}, {SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED:'false'})).status,'disabled');
  assert.equal((await f.tick(monday,{}, {ZENITH_COMPETITION_ENVIRONMENT:'testing'})).status,'disabled');
  assert.equal((await f.tick(monday-1)).status,'outside_window');
  assert.equal((await f.tick(monday+86400)).status,'outside_window');
  f.lose();
  for(let i=0;i<4;i++){const r=await f.tick(monday+i*300);assert.equal(r.captured,i+1);}
  assert.equal((await f.tick(monday+1200)).status,'captured_draft');
  assert.equal(f.puts(),4);
  assert.equal((await readWeeklyArchiveStatus(f.db,a)).publicationAllowed,false);
  assert.throws(()=>f.sql.exec('UPDATE season_weekly_archive_captures SET byte_length=100'),/immutable/);
  assert.throws(()=>f.sql.exec('DELETE FROM season_weekly_archive_periods'),/immutable/);
  assert.equal((await f.tick(monday+1500,{policy:async()=>({revision:2,policy:{divisions:['ML']}})})).status,'period_context_changed');
 }finally{f.sql.close()}
});
test('missing projection rotates; late and partial capture is not represented as complete',async()=>{
 const f=fixture();try{
  for(let i=0;i<4;i++)await f.tick(monday+i*300,{readMatch:async()=>{throw Error('stale')}});
  const r=await readWeeklyArchiveStatus(f.db,a);assert.equal(r.captured,1);assert.equal(r.status,'pending');assert.equal(r.missing.length,3);
  assert.equal((await f.tick(monday+86400)).status,'outside_window');assert.equal(f.puts(),1);
 }finally{f.sql.close()}
});
test('lost receipt recovers exact stored payload; malformed or mismatched object fails closed',async()=>{
 const f=fixture();try{
  // Simulate D1 failure after R2 storage. The next tick uses the same scope,
  // accepts the original payload, and does not regenerate it.
  f.sql.exec("CREATE TRIGGER lost_receipt BEFORE INSERT ON season_weekly_archive_captures BEGIN SELECT RAISE(ABORT,'lost'); END");
  assert.equal((await f.tick()).status,'capture_deferred');assert.equal(f.puts(),1);
  f.sql.exec('DROP TRIGGER lost_receipt');
  const k=[...f.objects.keys()][0],bytes=f.objects.get(k);
  f.objects.set(k,new TextEncoder().encode('{}'));
  assert.equal((await f.tick()).status,'capture_deferred');assert.equal(f.puts(),1);
  f.objects.set(k,bytes);
  const reject=async()=>{throw Error('must not regenerate')};
  assert.equal((await f.tick(monday,{readMatch:reject,readScrim:reject})).captured,1);assert.equal(f.puts(),1);
 }finally{f.sql.close()}
});

async function publicationFixture(){
 const f=fixture();
 f.sql.exec(readFileSync(new URL('../backend/api/migrations/0133_season_weekly_archive_publications.sql',import.meta.url),'utf8'));
 const repo=new Map(),calls=[];let lose=false;
 const config={owner:'CornerJockeys',repo:'stat-archive',branch:'weekly',token:'fake'};
 const configuration=()=>config;
 const putFile=async(_fetch,c,path,body,sha)=>{
  assert.equal(c.repo,'stat-archive');calls.push(path);
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),b=>b.toString(16).padStart(2,'0')).join('');
  assert.equal(digest,sha);
  if(repo.has(path))assert.equal(repo.get(path),body);else repo.set(path,body);
  if(lose){lose=false;throw Error('lost acknowledgement')}
 };
 const publish=(now=monday+3600,extra={},override={})=>processWeeklyArchivePublication({...f.env,SEASON_ARCHIVE_DELIVERY_ENABLED:'true',SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED:'true',...override},leagueId,{now,finishClock:()=>now,configuration,putFile,...extra});
 return {...f,repo,calls,publish,configuration,losePublication:()=>{lose=true}};
}
test('weekly publication waits for complete capture; one file per tick, immutable manifests last',async()=>{
 const f=await publicationFixture();try{
  assert.equal((await f.publish()).status,'idle');
  for(let i=0;i<3;i++)await f.tick(monday+i*300);
  assert.equal((await f.publish()).status,'idle');
  await f.tick(monday+900);
  assert.equal((await f.publish(monday+3600,{}, {SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED:'false'})).status,'disabled');
  assert.equal((await f.publish(monday+3600,{}, {TEST_CONTROL_DB:{}})).status,'disabled');
  for(let i=0;i<33;i++){
   const before=f.calls.length,r=await f.publish(monday+3600+300*i);
   assert.equal(r.status,i===32?'complete':'progress');assert.equal(f.calls.length,before+1);
  }
  const root='data/archives/weekly/Zenith/S1/2026-12-21/manifest.json';
  assert.equal(f.calls.at(-1),root);const m=JSON.parse(f.repo.get(root));
  assert.equal(m.seasonFinalized,false);assert.equal(m.seasonCoverageComplete,false);assert.equal(m.scopes.length,4);
  for(const s of m.scopes){
   const path=root.replace('manifest.json',s.path),body=f.repo.get(path),sm=JSON.parse(body);
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))),b=>b.toString(16).padStart(2,'0')).join('');
   assert.equal(digest,s.sha256);
   for(const file of sm.files)assert.ok(f.calls.indexOf(path.replace('manifest.json',file.name))<f.calls.indexOf(path));
  }
  assert.equal((await f.publish(monday+15000)).status,'idle');
  const r=await readWeeklyPublicationStatus(f.db,a);assert.equal(r.status,'complete');assert.equal(r.scopesVerified,4);assert.equal(r.filesVerified,32);
  assert.throws(()=>f.sql.exec("DELETE FROM season_weekly_archive_publication_files"),/immutable/);
 }finally{f.sql.close()}
});
test('weekly publication lost acknowledgement uses same bytes; destination change or altered capture blocked',async()=>{
 const f=await publicationFixture();try{
  for(let i=0;i<4;i++)await f.tick(monday+i*300);
  const n=monday+3600;f.losePublication();
  assert.equal((await f.publish(n)).status,'retry');assert.equal(f.repo.size,1);
  assert.equal((await f.publish(n+1)).status,'idle');
  assert.equal((await f.publish(n+300,{configuration:()=>({owner:'CornerJockeys',repo:'different',branch:'weekly'})})).status,'destination_conflict');
  assert.equal((await f.publish(n+300)).status,'progress');assert.equal(f.repo.size,1);assert.equal(f.calls[0],f.calls[1]);
  const k=[...f.objects.keys()].find(x=>x.includes('regular'));assert.ok(k);
  const original=f.objects.get(k);f.objects.set(k,new TextEncoder().encode('{}'));
  assert.equal((await f.publish(n+600)).status,'retry');assert.equal(f.repo.size,1);
  f.objects.set(k,original);
  assert.equal((await f.publish(n+900)).status,'progress');assert.equal(f.repo.size,2);
 }finally{f.sql.close()}
});
test('publication leases prevent stale acknowledgement and cap failures',async()=>{
 const f=await publicationFixture();try{
  for(let i=0;i<4;i++)await f.tick(monday+i*300);
  const n=monday+3600;let end=n;
  const r=await f.publish(n,{finishClock:()=>end,putFile:async()=>{end=n+301;}});
  assert.equal(r.status,'lease_lost');assert.equal((await readWeeklyPublicationStatus(f.db,a)).filesVerified,0);
  let now=n+301;
  for(let i=2;i<=5;i++){
   const x=await f.publish(now,{putFile:async()=>{throw Error('transport')}});
   assert.equal(x.status,i===5?'failed':'retry');now+=300*2**(i-1);
  }
  assert.equal((await f.publish(now)).status,'idle');assert.equal(f.repo.size,0);
 }finally{f.sql.close()}
});

test('manual weekly requests are atomic, staff-only, complete-capture-only and deduplicated',async()=>{
 const f=await publicationFixture();try{
  f.sql.exec("CREATE TABLE player_records(league_id,tmid_number,membership_status,PRIMARY KEY(league_id,tmid_number)); CREATE TABLE league_admins(league_id,tmid_number,status); INSERT INTO player_records VALUES('Zenith',16,'active'),('Zenith',17,'active'); INSERT INTO league_admins VALUES('Zenith',16,'active')");
  f.sql.exec(readFileSync(new URL('../backend/api/migrations/0134_season_weekly_archive_manual_requests.sql',import.meta.url),'utf8'));
  const env={...f.env,SEASON_ARCHIVE_COMMAND_ENABLED:'true',SEASON_ARCHIVE_DELIVERY_ENABLED:'true',SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED:'true'};
  const n=monday+3600,req={...a,actorTmidNumber:16,requestId:'123456789012345678',confirm:true};
  const request=(override={},e=env,now=n)=>requestWeeklyArchivePublication(e,{...req,...override},{now,configuration:f.configuration});
  await assert.rejects(request(),/incomplete/);
  for(let i=0;i<4;i++)await f.tick(monday+i*300);
  await assert.rejects(request({actorTmidNumber:17}),/admin_required/);
  await assert.rejects(request({confirm:false}),/invalid/);
  await assert.rejects(request({}, {...env,SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED:'false'}),/disabled/);
  const first=await request();assert.equal(first.status,'pending');assert.equal(first.priorStatus,'not_started');assert.equal(f.repo.size,0);
  assert.equal((await request()).priorStatus,'not_started');
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM season_weekly_archive_manual_requests').get().n,1);
  // One file has been verified, and then the next file exhausts retries.
  assert.equal((await f.publish(n)).status,'progress');
  let time=n+300;
  for(let i=1;i<=5;i++){assert.equal((await f.publish(time,{putFile:async()=>{throw Error('network')}})).status,i===5?'failed':'retry');time+=300*2**(i-1);}
  assert.equal((await request({},env,time)).status,'failed'); // replay cannot reset
  assert.equal(f.repo.size,1);
  assert.throws(()=>f.sql.exec("UPDATE season_weekly_archive_publications SET status='pending',failures=0"),/manual_retry_required/);
  const retry=await request({requestId:'123456789012345679'},env,time);
  assert.equal(retry.status,'pending');assert.equal(retry.priorStatus,'failed');assert.equal(retry.filesVerified,1);
  assert.equal((await f.publish(time)).status,'progress');
  assert.equal(f.repo.size,2);
  for(let i=0;i<31;i++)assert.equal((await f.publish(time+300*(i+1))).status,i===30?'complete':'progress');
  const completed=await request({requestId:'123456789012345682'},env,time+9600);assert.equal(completed.status,'complete');assert.equal(completed.priorStatus,'complete');assert.equal(f.repo.size,33);
  const newReq={...req,requestId:'123456789012345680'};
  await assert.rejects(requestWeeklyArchivePublication(env,newReq,{now:time,configuration:()=>({owner:'Other',repo:'new',branch:'test'})}),/destination_conflict/);
  assert.throws(()=>f.sql.exec('DELETE FROM season_weekly_archive_manual_requests'),/immutable/);
  f.sql.exec("UPDATE league_admins SET status='revoked'");
  await assert.rejects(request({requestId:'123456789012345681'},env,time),/admin_required/);
 }finally{f.sql.close()}
});
