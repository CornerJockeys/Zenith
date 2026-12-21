import {requestSeasonArchive} from '../backend/api/src/season-archive-operations.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareSeasonClosingDraft,readSeasonClosingArchive} from '../backend/api/src/season-closing-record.js';
import {deliverSeasonRatingArchive} from '../backend/api/src/season-archive-delivery.js';
const a={leagueId:'Zenith',seasonId:'s1',revision:1};
const input={leagueId:'Zenith',seasonId:'s1',cutoffAt:100,policy:{method:'balanced_season_streams_v1',scrimWeightBps:5000,minimumScrims:1,minimumMatches:1,singleStream:'review'},coverage:{scrims:'complete',matches:'complete'},players:[{tmidNumber:1,openingRating:1250,scrims:{rating:1400,samples:5},matches:{rating:1500,samples:3}}]};
const env={ZENITH_COMPETITION_ENVIRONMENT:'production',SEASON_ARCHIVE_DELIVERY_ENABLED:'true',SEASON_ARCHIVE_GITHUB_OWNER:'CornerJockeys',SEASON_ARCHIVE_GITHUB_REPO:'Zenith',SEASON_ARCHIVE_GITHUB_BRANCH:'season-data',SEASON_ARCHIVE_GITHUB_TOKEN:'fake-test-only'};
async function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE seasons(league_id,season_id,status,ends_at,PRIMARY KEY(league_id,season_id));
 CREATE TABLE player_records(league_id,tmid_number,membership_status,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE league_admins(league_id,tmid_number,status);
 CREATE TABLE verification_config_generations(league_id,generation);
 -- Existing synthetic settlement/transport fixture. The actual 0138 view is
 -- independently exercised in test-season-settlement-coverage.mjs.
 CREATE TABLE season_closing_source_gaps(league_id,season_id,revision);
 CREATE TABLE current_competition_correction_holds(league_id,season_id);
 CREATE TABLE stale_season_ffa_rating(league_id,season_id);
 CREATE TABLE season_registrations(league_id,season_id,tmid_number,status);
 CREATE TABLE season_rating_seeds(league_id,season_id,tmid_number,rating);
 CREATE TABLE current_season_ffa_rating(league_id,season_id,tmid_number,rating,scrims_played,effective_at);
 CREATE TABLE matches(league_id,season_id,match_id,status);
 CREATE TABLE league_competition_events(league_id,match_id);
 CREATE TABLE scrim_intake_sessions(league_id,season_id,scrim_id,policy,status);
 CREATE TABLE season_ffa_rating_applications(league_id,season_id,scrim_id);
 INSERT INTO seasons VALUES('Zenith','s1','closed',100),('Zenith','s2','active',200);
 INSERT INTO player_records VALUES('Zenith',1,'active'),('Zenith',2,'active');INSERT INTO league_admins VALUES('Zenith',2,'active');
 INSERT INTO verification_config_generations VALUES('Zenith',10);
 INSERT INTO season_registrations VALUES('Zenith','s1',1,'active');
 INSERT INTO season_rating_seeds VALUES('Zenith','s1',1,1250);
 INSERT INTO current_season_ffa_rating VALUES('Zenith','s1',1,1400,5,99);
 INSERT INTO matches VALUES('Zenith','s1','m1','played');INSERT INTO league_competition_events VALUES('Zenith','m1');
 INSERT INTO scrim_intake_sessions VALUES('Zenith','s1','sr','competitive','closed');
 INSERT INTO season_ffa_rating_applications VALUES('Zenith','s1','sr');`);
 sql.exec(readFileSync(new URL('../backend/api/migrations/0130_season_closing_records.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../backend/api/migrations/0131_season_archive_requests.sql',import.meta.url),'utf8'));
 const db={prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>sql.prepare(q).run(...args)};}};}};
 const draft=await prepareSeasonClosingDraft(input);
 const insert=(d=draft)=>sql.prepare('INSERT INTO season_closing_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run('Zenith','s1',1,100,10,d.inputJson,d.inputSha256,d.settlementJson,d.settlementSha256,2,'Staff approved synthetic data',101);
 const unlock=()=>sql.exec('DROP TRIGGER season_closing_uncommissioned'); // disposable fixture only!
 return {sql,db,draft,insert,unlock};
}
function transports(){
 const objects=new Map(),remote=new Map(),events=[],state={failName:null,loseResponse:false};
 const bucket={async get(key){const bytes=objects.get(key);return bytes?{arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}:null;},async put(key,bytes,opts){assert.equal(opts.onlyIf.get('If-None-Match'),'*');if(objects.has(key))return null;objects.set(key,Uint8Array.from(bytes));events.push('R2 '+key.split('/').at(-1));return {};}};
 const fetcher=async(url,opts)=>{
  assert.ok(url.startsWith('https://api.github.com/repos/CornerJockeys/Zenith/contents/'));assert.equal(opts.redirect,'error');
  const path=new URL(url).pathname,name=path.split('/').at(-1);
  if(opts.method==='PUT'){
   const body=JSON.parse(opts.body);assert.ok(!Object.hasOwn(body,'sha'));assert.equal(body.branch,'season-data');
   if(name===state.failName)return new Response(null,{status:503});
   if(remote.has(path))return new Response(null,{status:409});
   remote.set(path,body.content);events.push('GH '+name);
   if(state.loseResponse){state.loseResponse=false;throw Error('simulated lost reply');}
   return new Response(null,{status:201});
  }
  assert.equal(new URL(url).searchParams.get('ref'),'season-data');
  const content=remote.get(path);return content?Response.json({type:'file',encoding:'base64',content,size:Buffer.from(content,'base64').length}):new Response(null,{status:404});
 };
 return {bucket,fetcher,objects,remote,events,state};
}
test('uncommissioned closing insert denied; staged record guards, immutable storage and deterministic canonical archive',async()=>{
 const f=await fixture();
 try{
  assert.throws(()=>f.insert(),/season_closing_uncommissioned/);
  await assert.rejects(readSeasonClosingArchive(f.db,a),/record_missing/);
  f.unlock();f.sql.exec("INSERT INTO current_competition_correction_holds VALUES('Zenith','s1')");
  assert.throws(()=>f.insert(),/context_changed/);f.sql.exec('DELETE FROM current_competition_correction_holds');
  f.sql.exec("INSERT INTO season_registrations VALUES('Zenith','s1',2,'active')");
  assert.throws(()=>f.insert(),/context_changed/);f.sql.exec('DELETE FROM season_registrations WHERE tmid_number=2');
  f.insert();assert.throws(()=>f.insert(),/UNIQUE/);
  assert.throws(()=>f.sql.exec("UPDATE season_closing_records SET reason='changed'"),/immutable/);
  assert.throws(()=>f.sql.exec('DELETE FROM season_closing_records'),/immutable/);
  const b=await readSeasonClosingArchive(f.db,a);assert.deepEqual(b,await readSeasonClosingArchive(f.db,a));
  assert.equal(b.manifest.scope,'salary_and_elo_only');assert.equal(b.manifest.schema,'zenith.season-rating-archive.v1');
  assert.ok(b.files['player_salaries.csv'].includes('1,125,145,250,290,weighted_streams'));
  assert.ok(!JSON.stringify(b).includes('Staff approved synthetic data'));
  f.sql.exec("UPDATE verification_config_generations SET generation=11");
  await assert.rejects(readSeasonClosingArchive(f.db,a),/context_changed/);
 }finally{f.sql.close();}
});
test('archive refuses corrupt staged snapshot and cross-season scope',async()=>{
 const f=await fixture();
 try{f.unlock();f.insert({...f.draft,settlementSha256:'0'.repeat(64)});
  await assert.rejects(readSeasonClosingArchive(f.db,a),/record_corrupt/);
  await assert.rejects(readSeasonClosingArchive(f.db,{...a,seasonId:'s2'}),/record_missing/);
 }finally{f.sql.close();}
});
test('default-off, R2 first, manifest last, interrupted GitHub delivery retries with no duplicate writes',async()=>{
 const f=await fixture(),t=transports();const deliver=(e=env)=>deliverSeasonRatingArchive(f.db,t.bucket,e,a,{fetcher:t.fetcher,clock:()=>102});
 try{
  await assert.rejects(deliver({...env,SEASON_ARCHIVE_DELIVERY_ENABLED:'false'}),/disabled/);
  await assert.rejects(deliver({...env,ZENITH_COMPETITION_ENVIRONMENT:'testing'}),/disabled/);
  await assert.rejects(deliver(),/record_missing/);assert.equal(t.events.length,0);
  f.unlock();f.insert();t.state.failName='player_elo.csv';
  await assert.rejects(deliver(),/github_write_failed/);
  assert.deepEqual(t.events,['R2 player_salaries.csv','R2 player_elo.csv','R2 manifest.json','GH player_salaries.csv']);
  assert.deepEqual(f.sql.prepare('SELECT destination FROM season_archive_deliveries').all().map(r=>r.destination),['r2']);
  t.state.failName=null;t.state.loseResponse=true;
  const result=await deliver();assert.equal(result.salaryChanged,false);
  assert.deepEqual(t.events,['R2 player_salaries.csv','R2 player_elo.csv','R2 manifest.json','GH player_salaries.csv','GH player_elo.csv','GH manifest.json']);
  assert.deepEqual(await deliver(),result);assert.equal(t.events.length,6);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM season_archive_deliveries').get().n,2);
  assert.throws(()=>f.sql.exec('DELETE FROM season_archive_deliveries'),/immutable/);
  await assert.rejects(deliver({...env,SEASON_ARCHIVE_GITHUB_BRANCH:'other'}),/receipt_conflict/);
  // A matching metadata claim cannot hide changed contents.
  const key=[...t.objects.keys()].find(k=>k.endsWith('player_elo.csv'));t.objects.set(key,Uint8Array.from([1,2,3]));
  await assert.rejects(deliver(),/r2_conflict/);assert.equal(t.events.length,6);
 }finally{f.sql.close();}
});
test('wrong existing GitHub bytes are never replaced and no manifest or delivery receipt is asserted',async()=>{
 const f=await fixture(),t=transports();
 try{f.unlock();f.insert();const artifact=await readSeasonClosingArchive(f.db,a);
  const dir='/repos/CornerJockeys/Zenith/contents/data/archives/Zenith/s1/r1-'+artifact.manifest.settlementSha256;
  t.remote.set(dir+'/player_salaries.csv',Buffer.from('not the expected archive').toString('base64'));
  await assert.rejects(deliverSeasonRatingArchive(f.db,t.bucket,env,a,{fetcher:t.fetcher,clock:()=>102}),/github_conflict/);
  assert.equal(t.remote.size,1);assert.equal(f.sql.prepare("SELECT count(*) n FROM season_archive_deliveries WHERE destination='github'").get().n,0);
 }finally{f.sql.close();}
});

test('a correction during delivery fences the remaining manifest and receipt',async()=>{
 const f=await fixture(),t=transports();
 try{
  f.unlock();f.insert();
  const fetcher=async(url,opts)=>{
   const response=await t.fetcher(url,opts);
   if(opts.method==='PUT'&&url.endsWith('/player_elo.csv'))f.sql.exec("UPDATE verification_config_generations SET generation=11");
   return response;
  };
  await assert.rejects(deliverSeasonRatingArchive(f.db,t.bucket,env,a,{fetcher,clock:()=>102}),/context_changed/);
  assert.ok(!t.events.includes('GH manifest.json'));
  assert.equal(f.sql.prepare("SELECT count(*) n FROM season_archive_deliveries WHERE destination='github'").get().n,0);
 }finally{f.sql.close();}
});

test('real canonical closing record is required for manual queue request and duplicate confirmation is idempotent',async()=>{
 const f=await fixture();
 const e={...env,OPS_CONTROL_DB:f.db,RECORDINGS_BUCKET:{},SEASON_ARCHIVE_COMMAND_ENABLED:'true'};
 const scope={...a,actorTmidNumber:2,confirm:true};
 try{
  await assert.rejects(requestSeasonArchive(e,scope,{now:102}),/record_missing/);
  f.unlock();f.insert();
  await assert.rejects(requestSeasonArchive(e,{...scope,confirm:false},{now:102}),/invalid/);
  const first=await requestSeasonArchive(e,scope,{now:102});
  assert.equal(first.status,'pending');assert.deepEqual(first,await requestSeasonArchive(e,scope,{now:103}));
  assert.equal(f.sql.prepare('SELECT count(*) n FROM season_archive_requests').get().n,1);
 }finally{f.sql.close();}
});
