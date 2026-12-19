// Read-only production/testing identity comparison. Run from the repo root.
// No raw identity attributes are printed or written to disk.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../backend/api/', import.meta.url));
const league = 'Zenith';
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
function queryBatch(test, statements) {
  const args = ['--yes','wrangler@4.125.0','d1','execute',test?'zenith-test':'zenith-prod',
    ...(test?['--env','testing']:[]),'--remote','--json','--command',statements.join(';\n')];
  let out;
  try { out = execFileSync('npx',args,{cwd,encoding:'utf8',timeout:120000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']}); }
  catch (error) {
    const diagnostic = String(error?.stderr ?? '') + '\n' + String(error?.stdout ?? '');
    const known = ['not authorized','no such table','no such function','syntax error','SQLITE_ERROR','SQLITE_AUTH','authentication','permission','rate limit','timed out'].find(value => diagnostic.toLowerCase().includes(value.toLowerCase()));
    throw new Error('Read-only D1 query failed for '+(test?'testing':'production')+
      (known ? '; diagnostic: '+known : '')+'; Wrangler exit '+(error?.status ?? error?.code ?? 'unknown'));
  }
  const results = JSON.parse(out);
  if (!Array.isArray(results) || results.length!==statements.length || results.some(r=>r.success!==true || !Array.isArray(r.results)))
    throw new Error('Unexpected Wrangler batch result; inspection incomplete.');
  return results.map(r=>r.results);
}
function query(test,sql){return queryBatch(test,[sql])[0];}
const sql = "SELECT tmid_number,discord_user_id,lower(tm_account_id) AS tm_account_id,membership_status FROM player_records WHERE league_id='Zenith' ORDER BY tmid_number";
const prod=query(false,sql), test=query(true,sql);
const map = (rows,k)=>new Map(rows.map(row=>[String(row[k]),row]));
const ids=map(test,'tmid_number'), discord=map(test,'discord_user_id'), accounts=map(test,'tm_account_id');
const canonicalDiscord=map(prod,'discord_user_id'), canonicalAccounts=map(prod,'tm_account_id');
const report={league,productionCount:prod.length,testingCount:test.length,matched:[],missing:[],conflicts:[],testingOnly:[]};
for (const p of prod) {
  const d=discord.get(String(p.discord_user_id)), a=accounts.get(String(p.tm_account_id)), t=ids.get(String(p.tmid_number));
  if (d && d===a && d===t) report.matched.push(p.tmid_number);
  else if (!d && !a && !t) report.missing.push(p.tmid_number);
  else report.conflicts.push({productionTmid:p.tmid_number,testDiscordTmid:d?.tmid_number??null,testAccountTmid:a?.tmid_number??null,testOccupantTmid:t?.tmid_number??null});
}
for (const t of test) if(!canonicalDiscord.has(String(t.discord_user_id))&&!canonicalAccounts.has(String(t.tm_account_id))) report.testingOnly.push(t.tmid_number);
// The comparison is independent of schema introspection. D1 may reject
// table-valued PRAGMA functions; use standalone PRAGMAs only on explicit request.
const affected = [...new Set(report.conflicts.flatMap(c=>[c.testDiscordTmid,c.testAccountTmid,c.testOccupantTmid]).filter(Number.isSafeInteger))];
report.directReferenceCounts=[];
report.referenceInspection={status:affected.length?'not_requested':'not_needed',failedTables:[]};
if(affected.length && process.argv.includes('--references')) {
  const ident = s => '"' + String(s).replaceAll('"','""') + '"';
  try {
    console.error('Inspecting testing schema…');
    const tables=query(true,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name");
    report.referenceInspection.status='complete';
    const candidates=[];
    const batchSize=20;
    for(let i=0;i<tables.length;i+=batchSize){
      const chunk=tables.slice(i,i+batchSize);
      console.error('Foreign keys: '+Math.min(i+chunk.length,tables.length)+' / '+tables.length+' tables');
      try{
        const rows=queryBatch(true,chunk.map(({name})=>`PRAGMA foreign_key_list(${quote(name)})`));
        rows.forEach((refs,index)=>refs.filter(f=>f.table==='player_records' && f.to==='tmid_number').forEach(f=>candidates.push({table_name:chunk[index].name,column_name:f.from})));
      }catch(error){
        report.referenceInspection.status='partial';
        report.referenceInspection.failedTables.push(...chunk.map(({name})=>({table:name,error:error.message})));
      }
    }
    const names=[...new Set(candidates.map(c=>c.table_name))];
    const scoped=new Set();
    for(let i=0;i<names.length;i+=batchSize){
      const chunk=names.slice(i,i+batchSize);
      console.error('Column scope: '+Math.min(i+chunk.length,names.length)+' / '+names.length+' tables');
      try{
        const rows=queryBatch(true,chunk.map(name=>`PRAGMA table_info(${quote(name)})`));
        rows.forEach((columns,index)=>{
          if(columns.some(c=>c.name==='league_id')) scoped.add(chunk[index]);
          else {
            report.referenceInspection.status='partial';
            report.directReferenceCounts.push(...candidates.filter(c=>c.table_name===chunk[index]).map(c=>({...c,unscoped:true})));
          }
        });
      }catch(error){
        report.referenceInspection.status='partial';
        report.referenceInspection.failedTables.push(...chunk.map(name=>({table:name,error:error.message})));
      }
    }
    const targets=candidates.filter(c=>scoped.has(c.table_name));
    for(let i=0;i<targets.length;i+=batchSize){
      const chunk=targets.slice(i,i+batchSize);
      console.error('Reference counts: '+Math.min(i+chunk.length,targets.length)+' / '+targets.length+' columns');
      try{
        const rows=queryBatch(true,chunk.map(({table_name,column_name})=>{
          const col=ident(column_name);
          return `SELECT ${col} AS tmid,COUNT(*) AS count FROM ${ident(table_name)} WHERE league_id=${quote(league)} AND ${col} IN (${affected.join(',')}) GROUP BY ${col}`;
        }));
        rows.forEach((counts,index)=>counts.forEach(c=>report.directReferenceCounts.push({...chunk[index],...c})));
      }catch(error){
        report.referenceInspection.status='partial';
        report.referenceInspection.failedTables.push(...chunk.map(c=>({table:c.table_name,error:error.message})));
      }
    }

  } catch(error) {
    report.referenceInspection.status='unavailable';
    report.referenceInspection.error=error.message;
  }
}
// Additional conservative inventory for scalar TMID columns not declared as
// foreign keys, plus JSON fields whose key explicitly denotes a TMID.
if (affected.length && process.argv.includes('--extended')) {
  const ident = s => '"' + String(s).replaceAll('"','""') + '"';
  const inspection = {status:'complete',scalarCounts:[],jsonCounts:[],failed:[],unscopedTables:[]};
  report.extendedInspection=inspection;
  const targets=[];
  try {
    console.error('Inspecting additional testing identity references…');
    const tables=query(true,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name");
    for(let i=0;i<tables.length;i+=20){
      const chunk=tables.slice(i,i+20);
      console.error('Extended schema: '+Math.min(i+chunk.length,tables.length)+' / '+tables.length);
      try {
        const rows=queryBatch(true,chunk.map(({name})=>`PRAGMA table_info(${quote(name)})`));
        rows.forEach((columns,index)=>{
          const name=chunk[index].name;
          if(name==='player_records'||name==='player_tmid_sequences')return;
          const candidate=columns.filter(c=>/tmid/i.test(c.name)||/json/i.test(c.name));
          if(!candidate.length)return;
          if(!columns.some(c=>c.name==='league_id')){
            inspection.unscopedTables.push(name); inspection.status='partial';return;
          }
          for(const c of candidate)targets.push({table:name,column:c.name,kind:/json/i.test(c.name)?'json':'scalar'});
        });
      }catch(error){inspection.status='partial';inspection.failed.push({tables:chunk.map(t=>t.name),error:error.message});}
    }
    const values=affected.flatMap(n=>[String(n),'TM'+n]).map(quote).join(',');
    for(let i=0;i<targets.length;i+=20){
      const chunk=targets.slice(i,i+20);
      console.error('Extended reference counts: '+Math.min(i+chunk.length,targets.length)+' / '+targets.length);
      try{
        const rows=queryBatch(true,chunk.map(({table,column,kind})=>{
          const c=ident(column),t=ident(table);
          if(kind==='scalar')return `SELECT upper(CAST(${c} AS TEXT)) AS value,COUNT(*) AS count FROM ${t} WHERE league_id=${quote(league)} AND upper(CAST(${c} AS TEXT)) IN (${values}) GROUP BY value`;
          return `SELECT upper(CAST(j.value AS TEXT)) AS value,COUNT(*) AS count FROM ${t} x, json_tree(CASE WHEN json_valid(x.${c}) THEN x.${c} ELSE 'null' END) j WHERE x.league_id=${quote(league)} AND lower(CAST(j.key AS TEXT)) LIKE '%tmid%' AND upper(CAST(j.value AS TEXT)) IN (${values}) GROUP BY value`;
        }));
        rows.forEach((counts,index)=>counts.forEach(c=>inspection[chunk[index].kind==='json'?'jsonCounts':'scalarCounts'].push({...chunk[index],...c})));
      }catch(error){inspection.status='partial';inspection.failed.push({columns:chunk,error:error.message});}
    }
    report.testingSequence=query(true,"SELECT next_tmid_number FROM player_tmid_sequences WHERE league_id='Zenith'");
    report.recorderDeviceCounts=query(true,"SELECT tmid_number,COUNT(*) AS total,SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS active FROM recorder_devices WHERE league_id='Zenith' AND tmid_number IN ("+affected.join(',')+") GROUP BY tmid_number");
  }catch(error){inspection.status='partial';inspection.failed.push({error:error.message});}
}
report.note='Read-only identity comparison. Reference inspection is optional and covers declared direct foreign keys only; extended inspection covers named scalar and JSON TMID keys only, not arbitrary embedded references. No writes performed.';
console.log(JSON.stringify(report,null,2));
