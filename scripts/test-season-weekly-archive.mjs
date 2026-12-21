import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {processWeeklyArchiveCapture,readWeeklyArchiveStatus,weeklyArchiveScopes} from '../backend/api/src/season-weekly-archive.js';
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
 return {sql,db,objects,tick,puts:()=>putCount,lose:()=>{lost=true}};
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
