import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {readSeasonSettlementReadiness} from '../backend/api/src/season-settlement.js';
import {prepareSeasonClosingDraft,readVerifiedSeasonClosingRecord} from '../backend/api/src/season-closing-record.js';
const sha='a'.repeat(64),asOf=3000,cutoff=2000,leagueId='Zenith',seasonId='s1';
const scope={leagueId,seasonId,actorTmidNumber:1};
const closeScope={leagueId,seasonId,revision:1};
const policy={method:'balanced_season_streams_v1',scrimWeightBps:5000,minimumScrims:1,minimumMatches:1,singleStream:'review'};
function fixture(){
 const s=new DatabaseSync(':memory:');
 // Actual prerequisite column names from 0041, 0079, 0083, 0127/0128, 0137.
 // All real migration files are also applied in the Match-Day CI schema check.
 s.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE seasons(league_id TEXT,season_id TEXT,status TEXT,starts_at INTEGER,ends_at INTEGER,PRIMARY KEY(league_id,season_id));
 CREATE TABLE player_records(league_id TEXT,tmid_number INTEGER,PRIMARY KEY(league_id,tmid_number));
 CREATE TABLE league_admins(league_id TEXT,tmid_number INTEGER,status TEXT);
 CREATE TABLE verification_config_generations(league_id TEXT,generation INTEGER);
 CREATE TABLE season_rating_opening_policies(league_id TEXT,season_id TEXT);
 CREATE TABLE season_rating_seeds(league_id TEXT,season_id TEXT,tmid_number INTEGER,rating INTEGER,evidence_json TEXT);
 CREATE TABLE season_registrations(league_id TEXT,season_id TEXT,tmid_number INTEGER,status TEXT);
 CREATE TABLE matches(league_id TEXT,season_id TEXT,match_id TEXT,status TEXT,PRIMARY KEY(league_id,match_id));
 CREATE TABLE league_competition_events(event_id INTEGER PRIMARY KEY,league_id TEXT,season_id TEXT,match_id TEXT,scope_origin TEXT,source_kind TEXT,source_id TEXT,scheduled_start_at INTEGER,source_recorded_at INTEGER,home_team_key TEXT,away_team_key TEXT,schedule_version INTEGER);
 CREATE TABLE match_publications(league_id TEXT,match_id TEXT,publication_id TEXT,result_sha256 TEXT,publication_method TEXT,verifier_status TEXT,published_at INTEGER);
 CREATE TABLE current_competition_correction_holds(league_id TEXT,season_id TEXT,target_kind TEXT,target_id TEXT);
 CREATE TABLE current_match_result_replacements(event_id INTEGER);
 CREATE TABLE ncp_withdrawal_decisions(league_id TEXT,match_id TEXT,event_id INTEGER);
 CREATE TABLE match_outcome_events(league_id TEXT,match_id TEXT,source_id TEXT,outcome_type TEXT,created_at INTEGER,penalized_team_key TEXT);
 CREATE TABLE match_ncp_cases(league_id TEXT,match_id TEXT,case_id TEXT,status TEXT,schedule_version INTEGER,penalized_team_key TEXT,resolved_at INTEGER);
 CREATE TABLE match_ncp_votes(league_id TEXT,case_id TEXT,team_key TEXT,actor_tmid_number INTEGER,response TEXT);
 CREATE TABLE season_match_rating_policies(league_id TEXT,season_id TEXT,recorded_at INTEGER);
 CREATE TABLE season_match_rating_applications(league_id TEXT,season_id TEXT,match_id TEXT,event_id INTEGER,source_id TEXT,result_sha256 TEXT,started_at INTEGER,closed_at INTEGER,updates_json TEXT);
 CREATE TABLE season_match_rating_entries(league_id TEXT,season_id TEXT,match_id TEXT);
 CREATE TABLE current_season_match_rating(league_id TEXT,season_id TEXT,tmid_number INTEGER,rating INTEGER,matches_played INTEGER,effective_at INTEGER);
 CREATE TABLE stale_season_match_rating(league_id TEXT,season_id TEXT);
 CREATE TABLE scrim_intake_sessions(league_id TEXT,season_id TEXT,scrim_id TEXT,policy TEXT,status TEXT,closed_at INTEGER,evidence_revision INTEGER);
 CREATE TABLE scrim_accepted_results(league_id TEXT,scrim_id TEXT,result_sha256 TEXT);
 CREATE TABLE season_ffa_rating_applications(league_id TEXT,season_id TEXT,scrim_id TEXT,result_sha256 TEXT,evidence_revision INTEGER,started_at INTEGER,closed_at INTEGER);
 CREATE TABLE season_ffa_rating_entries(league_id TEXT,season_id TEXT,scrim_id TEXT);
 CREATE TABLE current_season_ffa_rating(league_id TEXT,season_id TEXT,tmid_number INTEGER,rating INTEGER,scrims_played INTEGER,effective_at INTEGER);
 CREATE TABLE stale_season_ffa_rating(league_id TEXT,season_id TEXT);
 CREATE TABLE season_rating_carry_forward_links(league_id TEXT,season_id TEXT,source_season_id TEXT,source_revision INTEGER);
 INSERT INTO seasons VALUES('Zenith','s1','closed',1000,2000),('Zenith','s2','active',2000,4000),('Other','s1','closed',1000,2000);
 INSERT INTO player_records VALUES('Zenith',1);INSERT INTO league_admins VALUES('Zenith',1,'active');
 INSERT INTO verification_config_generations VALUES('Zenith',7);
 INSERT INTO season_rating_opening_policies VALUES('Zenith','s1');
 INSERT INTO season_rating_seeds VALUES('Zenith','s1',1,1000,'{}');
 INSERT INTO season_registrations VALUES('Zenith','s1',1,'active');
 INSERT INTO season_match_rating_policies VALUES('Zenith','s1',1100);
 INSERT INTO current_season_match_rating VALUES('Zenith','s1',1,1000,0,1100);
 INSERT INTO current_season_ffa_rating VALUES('Zenith','s1',1,1000,0,1100);`);
 for(const name of ['0130_season_closing_records.sql','0138_season_settlement_source_coverage.sql'])s.exec(readFileSync(new URL('../backend/api/migrations/'+name,import.meta.url),'utf8'));
 const db={prepare:sql=>({bind:(...args)=>({first:async()=>s.prepare(sql).get(...args)??null})})};
 let seq=0;
 const match=(id,{kind='publication',status='played',season='s1',league='Zenith',event=true,eventSeason=season}={})=>{
  const eventId=++seq,source='p'+eventId;
  s.prepare('INSERT INTO matches VALUES(?,?,?,?)').run(league,season,id,status);
  if(event)s.prepare("INSERT INTO league_competition_events VALUES(?,?,?,?,'at_source',?,?,1500,1700,'home','away',1)").run(eventId,league,eventSeason,id,kind,source);
  if(event&&kind==='publication')s.prepare("INSERT INTO match_publications VALUES(?,?,?,?,'normal','pass',1700)").run(league,id,source,sha);
  if(event&&kind==='ncp'){
   s.prepare("INSERT INTO match_outcome_events VALUES(?,?,?,'ncp',1700,'home')").run(league,id,source);
   s.prepare("INSERT INTO match_ncp_cases VALUES(?,?,?,'processed',1,'home',1700)").run(league,id,source);
   const vote=s.prepare("INSERT INTO match_ncp_votes VALUES(?,?,?,?,'accepted')");
   vote.run(league,source,'home',10);vote.run(league,source,'away',20);
  }
  return {id,eventId,source,season,league};
 };
 const rate=(m,closedAt=1600)=>{
  s.prepare('INSERT INTO season_match_rating_applications VALUES(?,?,?,?,?,?,1400,?,?)').run(m.league,m.season,m.id,m.eventId,m.source,sha,closedAt,JSON.stringify([1,2,3,4]));
  const entry=s.prepare('INSERT INTO season_match_rating_entries VALUES(?,?,?)');for(let i=0;i<4;i++)entry.run(m.league,m.season,m.id);
 };
 const scrim=(id,{kind='competitive',status='closed',accepted=true,rated=false,closedAt=1600}={})=>{
  s.prepare("INSERT INTO scrim_intake_sessions VALUES('Zenith','s1',?,?,?,?,1)").run(id,kind,status,closedAt);
  if(accepted)s.prepare("INSERT INTO scrim_accepted_results VALUES('Zenith',?,?)").run(id,sha);
  if(rated){
   s.prepare("INSERT INTO season_ffa_rating_applications VALUES('Zenith','s1',?,?,1,1400,?)").run(id,sha,closedAt);
   const entry=s.prepare("INSERT INTO season_ffa_rating_entries VALUES('Zenith','s1',?)");for(let i=0;i<4;i++)entry.run(id);
  }
 };
 const read=()=>readSeasonSettlementReadiness(db,scope,{now:asOf});
 const statuses=(stream)=>Object.fromEntries(s.prepare(`SELECT ${stream}_id AS id,coverage_status AS status FROM season_settlement_${stream}_coverage WHERE league_id='Zenith' AND season_id='s1'`).all().map(x=>[x.id,x.status]));
 const insert=async(input)=>{
  const draft=await prepareSeasonClosingDraft(input??{leagueId,seasonId,cutoffAt:cutoff,policy,coverage:{matches:'complete',scrims:'complete'},players:[{tmidNumber:1,openingRating:1000,matches:{rating:1000,samples:0},scrims:{rating:1000,samples:0}}]});
  return s.prepare("INSERT INTO season_closing_records VALUES('Zenith','s1',1,2000,7,?,?,?,?,1,'Synthetic fixture',2100)").run(draft.inputJson,draft.inputSha256,draft.settlementJson,draft.settlementSha256);
 };
 return {s,db,match,rate,scrim,read,statuses,insert};
}
test('metadata-only NCP is separated from rated races, absent events, and cancelled fixtures; no authority',async()=>{
 const f=fixture();try{
  f.match('ncp',{kind:'ncp'});f.match('missing',{event:false});f.match('cancel',{status:'cancelled',event:false});
  f.match('pending');const done=f.match('rated');f.rate(done);
  f.match('other-season',{season:'s2'});f.match('other-league',{league:'Other'});
  assert.deepEqual(f.statuses('match'),{ncp:'ncp_metadata_only',missing:'event_missing',cancel:'cancelled',pending:'rating_missing',rated:'rated_metadata_only'});
  const r=await f.read();assert.deepEqual(r.sourceCoverage.matches.counts,{cancelled:1,event_missing:1,ncp_metadata_only:1,rated_metadata_only:1,rating_missing:1});
  assert.equal(r.sourceCoverage.matches.gapCount,2);assert.equal(r.counts.matches,4);assert.equal(r.counts.matchesWithoutEvent,1);
  assert.equal(r.finalizationAvailable,false);assert.equal(r.sourceCoverage.matches.coverageComplete,false);
  assert.equal(r.sourceCoverage.scrims.status,'metadata_only');assert.equal(r.sourceCoverage.scrims.coverageComplete,false);
  await assert.rejects(readSeasonSettlementReadiness(f.db,{...scope,actorTmidNumber:99},{now:asOf}),/league_admin_required/);
 }finally{f.s.close();}
});
test('NCP without bilateral confirmation or withdrawn; administrative, superseded, duplicate, unscoped and out-of-cutoff events refuse',async()=>{
 const f=fixture();try{
  const denied=f.match('unconfirmed',{kind:'ncp'});f.s.prepare("DELETE FROM match_ncp_votes WHERE case_id=? AND team_key='away'").run(denied.source);
  const withdrawn=f.match('withdrawn',{kind:'ncp'});f.s.prepare("INSERT INTO ncp_withdrawal_decisions VALUES('Zenith',?,?)").run(withdrawn.id,withdrawn.eventId);
  const admin=f.match('admin');f.s.prepare("UPDATE match_publications SET publication_method='administrative_push' WHERE publication_id=?").run(admin.source);
  const replaced=f.match('replaced');f.s.prepare("INSERT INTO current_match_result_replacements VALUES(?)").run(replaced.eventId);
  const dupe=f.match('dupe');f.s.prepare("INSERT INTO league_competition_events SELECT 99,league_id,season_id,match_id,scope_origin,'ncp','dup',scheduled_start_at,source_recorded_at,home_team_key,away_team_key,schedule_version FROM league_competition_events WHERE event_id=?").run(dupe.eventId);
  f.match('unscoped',{eventSeason:null});
  const late=f.match('late');f.rate(late,cutoff);
  const partial=f.match('partial');f.rate(partial);f.s.exec("DELETE FROM season_match_rating_entries WHERE rowid=(SELECT min(rowid) FROM season_match_rating_entries WHERE match_id='partial')");
  assert.deepEqual(f.statuses('match'),{unconfirmed:'ncp_unconfirmed',withdrawn:'ncp_withdrawn',admin:'publication_unconfirmed',replaced:'replacement_requires_replay',dupe:'multiple_events',unscoped:'scope_unconfirmed',late:'rating_outside_cutoff',partial:'rating_entries_incomplete'});
  assert.equal((await f.read()).sourceCoverage.matches.gapCount,8);
 }finally{f.s.close();}
});
test('competitive scrims need closed accepted evidence and complete applications; casual and development remain excluded',async()=>{
 const f=fixture();try{
  f.scrim('dev',{kind:'development',status:'collecting',accepted:false});
  f.scrim('casual',{kind:'casual'});f.scrim('cancel',{status:'cancelled',accepted:false});
  f.scrim('open',{status:'collecting',accepted:false});f.scrim('no-result',{accepted:false});
  f.scrim('unrated');f.scrim('rated',{rated:true});f.scrim('late',{rated:true,closedAt:cutoff});
  f.scrim('partial',{rated:true});f.s.exec("DELETE FROM season_ffa_rating_entries WHERE rowid=(SELECT min(rowid) FROM season_ffa_rating_entries WHERE scrim_id='partial')");
  assert.deepEqual(f.statuses('scrim'),{dev:'excluded_noncompetitive',casual:'excluded_noncompetitive',cancel:'cancelled',open:'session_unclosed','no-result':'accepted_result_missing',unrated:'rating_missing',rated:'rated_metadata_only',late:'rating_outside_cutoff',partial:'rating_entries_incomplete'});
  const r=await f.read();assert.equal(r.sourceCoverage.scrims.gapCount,5);assert.equal(r.sourceCoverage.scrims.authorityVerified,false);
 }finally{f.s.close();}
});
test('empty metadata does not prove inactivity; stale histories and out-of-scope applications fence EOS',async()=>{
 const f=fixture();try{
  let r=await f.read();assert.deepEqual(r.sourceCoverage.matches.counts,{});assert.equal(r.sourceCoverage.matches.status,'metadata_only');assert.equal(r.sourceCoverage.matches.coverageComplete,false);
  f.s.exec("INSERT INTO stale_season_match_rating VALUES('Zenith','s1'); INSERT INTO stale_season_ffa_rating VALUES('Zenith','s1'); INSERT INTO season_match_rating_applications VALUES('Zenith','s1','foreign',99,'p99','abc',1400,1600,'[]');");
  f.match('wrong-season-event',{season:'s2',eventSeason:'s1'});
  r=await f.read();assert.equal(r.sourceCoverage.matches.status,'stale');assert.equal(r.sourceCoverage.matches.gapCount,3);assert.equal(r.sourceCoverage.scrims.status,'stale');assert.ok(r.blockers.includes('match_history_stale'));
 }finally{f.s.close();}
});
test('closing lock survives; after synthetic isolated lock removal exact match history and downstream source fences are required',async()=>{
 const f=fixture();try{
  f.match('ncp',{kind:'ncp'});
  await assert.rejects(f.insert(),/season_closing_uncommissioned/);
  // Test only, disposable fixture: never remove this production lock.
  f.s.exec('DROP TRIGGER season_closing_uncommissioned;');
  f.s.exec("UPDATE current_season_match_rating SET rating=1100,matches_played=1");
  await assert.rejects(f.insert(),/season_closing_match_coverage_unconfirmed/);
  f.s.exec("UPDATE current_season_match_rating SET rating=1000,matches_played=0");
  await f.insert();assert.ok(await readVerifiedSeasonClosingRecord(f.db,closeScope));
  // Late appearance or source correction cannot be ignored by delivery or next-season seed.
  f.match('late-record',{event:false});
  await assert.rejects(readVerifiedSeasonClosingRecord(f.db,closeScope),/season_closing_context_changed/);
  assert.throws(()=>f.s.prepare("INSERT INTO season_archive_deliveries VALUES('Zenith','s1',1,'r2','fake',?,2200)").run(sha),/season_archive_context_changed/);
  assert.throws(()=>f.s.exec("INSERT INTO season_rating_carry_forward_links VALUES('Zenith','s2','s1',1)"),/season_carry_forward_context_changed/);
  assert.throws(()=>f.s.exec(`INSERT INTO season_rating_seeds VALUES('Zenith','s2',1,1000,'{"source":"season_closing_carry_forward","sourceSeasonId":"s1","sourceRevision":1}')`),/season_carry_forward_context_changed/);
 }finally{f.s.close();}
});
