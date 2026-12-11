// One-time, operator-run reconciliation for the observed seven-row test registry.
// Preview is read-only. Production is queried only; all writes target zenith-test.
// Run with all testing writers paused and a fresh D1 Time Travel bookmark.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const cwd=fileURLToPath(new URL('../backend/api/',import.meta.url));
const config=JSON.parse(readFileSync(join(cwd,'wrangler.jsonc'),'utf8'));
const prodId='0e35ab80-1de9-4535-8130-e6ba344a7632';
const testId='851fff56-d485-4f91-ac98-0966f51dd430';
const prodBinding=config.d1_databases?.[0], testBinding=config.env?.testing?.d1_databases?.[0];
if(prodBinding?.database_id!==prodId||prodBinding?.database_name!=='zenith-prod'||
   testBinding?.database_id!==testId||testBinding?.database_name!=='zenith-test'||
   config.env?.testing?.vars?.ZENITH_COMPETITION_ENVIRONMENT!=='testing')
  throw Error('Database configuration differs from reviewed production/testing bindings.');
const apply=process.argv.includes('--apply');
if(apply&&!process.argv.includes('--backup-confirmed'))
  throw Error('A fresh testing Time Travel bookmark and paused test writers are required; pass --backup-confirmed only after both.');
function cli(test,extra) {
  const args=['--yes','wrangler@4.125.0','d1','execute',test?'zenith-test':'zenith-prod',...(test?['--env','testing']:[]),'--remote','--json',...extra];
  try{return execFileSync('npx',args,{cwd,encoding:'utf8',timeout:120000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});}
  catch(e){throw Error('D1 operation failed for '+(test?'testing':'production')+' (exit '+(e.status??e.code??'unknown')+'). Raw output withheld to protect identity data.');}
}
function select(test,sql){
  if(!/^SELECT\b/i.test(sql))throw Error('Only SELECT allowed through read path');
  const result=JSON.parse(cli(test,['--command',sql]));
  if(!Array.isArray(result)||result.length!==1||result[0].success!==true||!Array.isArray(result[0].results))throw Error('Unexpected D1 SELECT result');
  return result[0].results;
}
const sql="SELECT tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,membership_status,created_at,updated_at FROM player_records WHERE league_id='Zenith' ORDER BY tmid_number";
const production=select(false,sql), testing=select(true,sql);
const map=new Map([[1,2],[2,8],[3,4]]);
const synthetic=[900001,900002,900003,900004];
const same=(a,b)=>a&&b&&a.discord_user_id===b.discord_user_id&&String(a.tm_account_id).toLowerCase()===String(b.tm_account_id).toLowerCase();
const sortedIds=rows=>rows.map(r=>Number(r.tmid_number)).sort((a,b)=>a-b).join(',');
if(sortedIds(production)!==Array.from({length:13},(_,i)=>i+1).join(',')||
   sortedIds(testing)!==[1,2,3,...synthetic].join(','))
  throw Error('Registry changed from reviewed 13/7 snapshot; run comparison again.');
for(const [from,to] of map)if(!same(testing.find(r=>r.tmid_number===from),production.find(r=>r.tmid_number===to)))throw Error('Reviewed mapping no longer matches both identities.');
for(const id of synthetic)if(production.some(p=>p.discord_user_id===testing.find(t=>t.tmid_number===id).discord_user_id||String(p.tm_account_id).toLowerCase()===String(testing.find(t=>t.tmid_number===id).tm_account_id).toLowerCase()))throw Error('Synthetic identity overlaps production.');
for(const p of production)if(!/^\d{10,25}$/.test(String(p.discord_user_id))||! /^[0-9a-f-]{36}$/i.test(String(p.tm_account_id))||!p.discord_name||!p.tm_name||!p.tmio_url)throw Error('Unexpected production identity shape.');
const missing=production.filter(p=>![...map.values()].includes(p.tmid_number));
const projectionSql=table=>`SELECT COUNT(*) AS count FROM ${table} x JOIN competition_projection_jobs j ON j.job_id=x.job_id WHERE j.league_id='Zenith'`;
const projections=['competition_projection_inputs','competition_projection_results'].map(table=>({table,count:Number(select(true,projectionSql(table))[0]?.count)}));
if(projections.some(x=>x.count!==0))throw Error('Testing projections exist; inspect their immutable contents before remapping.');
const devices=select(true,"SELECT tmid_number,COUNT(*) AS count,SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS active FROM recorder_devices WHERE league_id='Zenith' AND tmid_number IN (1,2,3) GROUP BY tmid_number");
if(devices.length!==1||devices[0].tmid_number!==1||devices[0].count!==2||devices[0].active!==1)throw Error('Recorder device state differs from reviewed snapshot.');
const sequence=select(true,"SELECT next_tmid_number FROM player_tmid_sequences WHERE league_id='Zenith'")[0]?.next_tmid_number;
if(sequence!==4)throw Error('Testing allocation sequence changed; repeat comparison.');
const plan={mode:apply?'apply':'preview',mapping:[...map].map(([from,to])=>({from,to})),imports:missing.map(p=>p.tmid_number),synthetic,projections,devices,nextTmid:14,expectedCount:17,importMembership:'inactive',devicePolicy:'preserve records and revocation state; old TMID-bound capabilities rejected; renew or re-pair'};
console.log(JSON.stringify(plan,null,2));
// A single top-level INSERT invokes an atomic SQLite trigger. Its guarded
// identity moves and imports either succeed together or roll back together.
// The transient helper is not a production migration and stores no retained data.
const helper='_zenith_test_identity_sync_20261210';
const trigger=helper+'_apply';
const ddl=`CREATE TABLE ${helper}(payload TEXT NOT NULL CHECK(json_valid(payload)))`;
const triggerSql=`CREATE TRIGGER ${trigger} AFTER INSERT ON ${helper} BEGIN
 SELECT RAISE(ABORT,'registry_changed') WHERE
 (SELECT COUNT(*) FROM player_records WHERE league_id='Zenith')<>7
 OR EXISTS(SELECT 1 FROM json_each(NEW.payload,'$.testing') x WHERE NOT EXISTS(
   SELECT 1 FROM player_records p WHERE p.league_id='Zenith'
   AND p.tmid_number=json_extract(x.value,'$.tmid_number')
   AND p.discord_user_id=json_extract(x.value,'$.discord_user_id')
   AND p.tm_account_id=json_extract(x.value,'$.tm_account_id')));
 SELECT RAISE(ABORT,'sequence_changed') WHERE NOT EXISTS(
   SELECT 1 FROM player_tmid_sequences WHERE league_id='Zenith' AND next_tmid_number=4);
 SELECT RAISE(ABORT,'projections_changed') WHERE EXISTS(
   SELECT 1 FROM competition_projection_inputs x JOIN competition_projection_jobs j ON j.job_id=x.job_id WHERE j.league_id='Zenith')
   OR EXISTS(SELECT 1 FROM competition_projection_results x JOIN competition_projection_jobs j ON j.job_id=x.job_id WHERE j.league_id='Zenith');
 SELECT RAISE(ABORT,'device_state_changed') WHERE
   (SELECT COUNT(*) FROM recorder_devices WHERE league_id='Zenith' AND tmid_number IN(1,2,3))<>2
   OR (SELECT COUNT(*) FROM recorder_devices WHERE league_id='Zenith' AND tmid_number=1 AND revoked_at IS NULL)<>1
   OR EXISTS(SELECT 1 FROM recorder_devices d WHERE d.league_id='Zenith' AND d.tmid_number IN(1,2,3)
      AND (d.tmid_number<>1 OR NOT EXISTS(SELECT 1 FROM player_records p WHERE p.league_id=d.league_id AND p.tmid_number=1 AND p.discord_user_id=d.discord_user_id AND p.tm_account_id=d.tm_account_id)));
 UPDATE player_records SET tmid_number=8 WHERE league_id='Zenith' AND tmid_number=2;
 UPDATE recorder_devices SET tmid_number=2 WHERE league_id='Zenith' AND tmid_number=1;
 UPDATE player_records SET tmid_number=2 WHERE league_id='Zenith' AND tmid_number=1;
 UPDATE player_records SET tmid_number=4 WHERE league_id='Zenith' AND tmid_number=3;
 INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,membership_status,created_at,updated_at)
 SELECT 'Zenith',json_extract(x.value,'$.tmid_number'),json_extract(x.value,'$.discord_user_id'),
 json_extract(x.value,'$.discord_name'),json_extract(x.value,'$.tm_name'),json_extract(x.value,'$.tmio_url'),
 json_extract(x.value,'$.tm_account_id'),json_extract(x.value,'$.discord_user_id'),'inactive',unixepoch(),unixepoch()
 FROM json_each(NEW.payload,'$.missing') x;
 UPDATE player_tmid_sequences SET next_tmid_number=14 WHERE league_id='Zenith';
 SELECT RAISE(ABORT,'unexpected_final_count') WHERE (SELECT COUNT(*) FROM player_records WHERE league_id='Zenith')<>17;
 DELETE FROM ${helper};
END`;
const payload=JSON.stringify({testing:testing.map(({tmid_number,discord_user_id,tm_account_id})=>({tmid_number,discord_user_id,tm_account_id})),missing});
const literal="'"+payload.replaceAll("'","''")+"'";
const insert=`INSERT INTO ${helper}(payload) VALUES(${literal});`;
// Validate trigger syntax/foreign-key ordering in local SQLite before any remote write.
const local=new DatabaseSync(':memory:');
local.exec('PRAGMA foreign_keys=ON;');
local.exec(readFileSync(join(cwd,'migrations/0002_player_registry.sql'),'utf8'));
local.exec("ALTER TABLE player_records ADD COLUMN membership_status TEXT NOT NULL DEFAULT 'active';");
local.exec(readFileSync(join(cwd,'migrations/0019_recorder_devices.sql'),'utf8'));
local.exec("CREATE TABLE competition_projection_jobs(job_id TEXT PRIMARY KEY,league_id TEXT); CREATE TABLE competition_projection_inputs(job_id TEXT); CREATE TABLE competition_projection_results(job_id TEXT);");
const seed=local.prepare("INSERT INTO player_records(league_id,tmid_number,discord_user_id,discord_name,tm_name,tmio_url,tm_account_id,created_by_discord_user_id,membership_status,created_at,updated_at) VALUES('Zenith',?,?,?,?,?,?,?,?,?,?)");
for(const t of testing)seed.run(t.tmid_number,t.discord_user_id,t.discord_name,t.tm_name,t.tmio_url,t.tm_account_id,t.discord_user_id,t.membership_status,t.created_at,t.updated_at);
local.exec("INSERT INTO player_tmid_sequences VALUES('Zenith',4)");
const owner=testing.find(t=>t.tmid_number===1);
const seedDevice=local.prepare("INSERT INTO recorder_devices(league_id,device_id,discord_user_id,tmid_number,tm_account_id,credential_hash,created_at,revoked_at) VALUES('Zenith',?,?,1,?,'synthetic',1,?)");
seedDevice.run('local-active',owner.discord_user_id,owner.tm_account_id,null);
seedDevice.run('local-revoked',owner.discord_user_id,owner.tm_account_id,1);
local.exec(ddl+';'+triggerSql+';');
local.exec(insert);
if(local.prepare("SELECT COUNT(*) AS n FROM player_records").get().n!==17||local.prepare("SELECT COUNT(*) AS n FROM recorder_devices WHERE tmid_number=2").get().n!==2||local.prepare("SELECT COUNT(*) AS n FROM pragma_foreign_key_check").get().n!==0)throw Error('Local rehearsal failed');
local.close();
console.error('Local SQLite rehearsal passed.');
if(!apply){console.log('Preview only. No remote writes.');process.exit(0);}
console.error('Applying to testing only.');
const dir=mkdtempSync(join(tmpdir(),'zenith-test-sync-'));
let created=false,armed=false;
try {
  cli(true,['--command',ddl]); created=true;
  cli(true,['--command',triggerSql]); armed=true;
  const file=join(dir,'apply.sql');writeFileSync(file,insert,{mode:0o600});
  cli(true,['--yes','--file',file]);
  const after=select(true,sql);
  if(sortedIds(after)!==[...Array.from({length:13},(_,i)=>i+1),...synthetic].join(',')||
    production.some(p=>!same(p,after.find(t=>t.tmid_number===p.tmid_number))) ||
    synthetic.some(id=>!same(testing.find(t=>t.tmid_number===id),after.find(t=>t.tmid_number===id))) ||
    missing.some(p=>after.find(t=>t.tmid_number===p.tmid_number)?.membership_status!=='inactive'))
    throw Error('Post-write identity check failed; do not continue, review testing bookmark.');
  const afterDevices=select(true,"SELECT tmid_number,COUNT(*) AS count,SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS active FROM recorder_devices WHERE league_id='Zenith' AND tmid_number IN (1,2,3) GROUP BY tmid_number");
  if(afterDevices.length!==1||afterDevices[0].tmid_number!==2||afterDevices[0].count!==2||afterDevices[0].active!==1)throw Error('Post-write device check failed.');
  if(select(true,"SELECT next_tmid_number FROM player_tmid_sequences WHERE league_id='Zenith'")[0]?.next_tmid_number!==14)throw Error('Post-write sequence check failed.');
  console.log(JSON.stringify({status:'synchronized',productionMatches:13,testingOnly:synthetic,testingCount:17,nextTmid:14,devices:afterDevices},null,2));
}finally{
  rmSync(dir,{recursive:true,force:true});
  if(armed)try{cli(true,['--command','DROP TRIGGER '+trigger]);}catch{console.error('Manual cleanup required: '+trigger);}
  if(created)try{cli(true,['--command','DROP TABLE '+helper]);}catch{console.error('Manual cleanup required: '+helper);}
}
