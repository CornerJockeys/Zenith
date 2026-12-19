// Host-only entry point. No automatic migrations or production/Gateway startup.
import {readFile,readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
const action=process.argv[2]??'start';
const expected=process.env.SCRIM_BETA_EXPECTED_DATABASE?.trim();
const url=process.env.DATABASE_URL?.trim();
if(!['start','--inspect','--migrate'].includes(action)||process.argv.length>3||
 process.env.ZENITH_COMPETITION_ENVIRONMENT!=='testing'||!expected||!url)
 throw Error('Explicit testing environment, expected database and database connection required');
if(action==='start'&&process.env.SCRIM_HOSTED_BETA_INGRESS_ENABLED!=='true')
 throw Error('Hosted beta ingress must be explicitly configured');
if(action==='--migrate'&&process.env.SCRIM_BETA_MIGRATION_APPROVED!=='true')
 throw Error('One-off beta migration requires explicit operator approval');
const parsed=new URL(url);
if(!['postgres:','postgresql:'].includes(parsed.protocol)||decodeURIComponent(parsed.pathname.slice(1))!==expected)
 throw Error('Database URL does not match the expected isolated database');
const migrations=await readdir(new URL('../src/persistence/migrations/',import.meta.url));
const ordered=migrations.filter(n=>n.endsWith('.sql')).sort();
async function inspect(){
 const client=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:10000});
 try{
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const {rows:[identity]}=await client.query("SELECT current_database() AS database, current_user AS role, rolsuper FROM pg_roles WHERE rolname=current_user");
  if(identity?.database!==expected||identity?.rolsuper!==false)throw Error('Unexpected or privileged database identity; stop');
  const {rows:[registry]}=await client.query("SELECT to_regclass('schema_migrations') IS NOT NULL AS present");
  const applied=registry.present?(await client.query('SELECT name FROM schema_migrations')).rows.map(r=>r.name):[];
  const pending=ordered.filter(n=>!applied.includes(n));
  const unknown=applied.filter(n=>!ordered.includes(n));
  await client.query('COMMIT');
  console.log(JSON.stringify({database:identity.database,role:identity.role,pending,unknown},null,2));
  if(unknown.length)throw Error('Database has unexpected migrations');
  return pending;
 }finally{await client.end();}
}
try{
 let pending=await inspect();
 if(action==='--migrate'){
  // The operator explicitly approves this one-off job, never the service start.
  if(pending.length){
   const result=spawnSync('npm',['run','db:migrate'],{cwd:new URL('..',import.meta.url),stdio:'inherit'});
   if(result.error||result.status!==0)throw Error('Beta migration failed');
  }
  pending=await inspect();
  if(pending.length)throw Error('Beta migrations incomplete');
 }else if(action==='start'){
  if(pending.length)throw Error('Run the separately approved beta migration job before starting the service');
  await import('../dist/src/index.js');
 }
}catch{
 // Avoid connection strings and credential-bearing error details in hosted logs.
 console.error('Hosted beta preflight failed; verify database identity, permissions, migrations and runtime configuration.');
 process.exitCode=1;
}
