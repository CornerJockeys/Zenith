// Production pilot entry point. Database migrations are always a separate operation.
import pg from 'pg';
import {readdir} from 'node:fs/promises';
const expected=process.env.SCRIM_PILOT_DATABASE_NAME?.trim();
const url=process.env.DATABASE_URL?.trim();
try{
 if(process.env.ZENITH_COMPETITION_ENVIRONMENT!=='production'||process.env.SCRIM_PRODUCTION_PILOT_ENABLED!=='true'||
    !expected||!/^[-a-zA-Z0-9_]{1,63}$/.test(expected)||/test|sandbox|beta/i.test(expected)||!url)throw Error();
 const parsed=new URL(url);
 if(!['postgres:','postgresql:'].includes(parsed.protocol)||decodeURIComponent(parsed.pathname.slice(1))!==expected)throw Error();
 const client=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:10000});
 try{
  await client.connect();await client.query('BEGIN READ ONLY');
  const {rows:[identity]}=await client.query("SELECT current_database() AS database, rolsuper FROM pg_roles WHERE rolname=current_user");
  if(identity?.database!==expected||identity?.rolsuper!==false)throw Error();
  const applied=new Set((await client.query('SELECT name FROM schema_migrations')).rows.map(r=>r.name));
  const files=(await readdir(new URL('../src/persistence/migrations/',import.meta.url))).filter(n=>n.endsWith('.sql'));
  if(!files.length||files.some(n=>!applied.has(n))||[...applied].some(n=>!files.includes(n)))throw Error();
  await client.query('COMMIT');
 }finally{await client.end();}
 if(process.argv.includes('--inspect'))console.log('Production pilot database and migrations verified.');
 else await import('../dist/src/index.js');
}catch{
 console.error('Pilot startup refused. Verify production database identity, role and migration ledger.');
 process.exitCode=1;
}
