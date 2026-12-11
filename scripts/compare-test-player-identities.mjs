// Read-only production/testing identity comparison. Run from the repo root.
// No raw identity attributes are printed or written to disk.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../backend/api/', import.meta.url));
const league = 'Zenith';
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
function query(test, sql) {
  const args = ['--yes','wrangler@4.125.0','d1','execute',test?'zenith-test':'zenith-prod',
    ...(test?['--env','testing']:[]),'--remote','--json','--command',sql];
  let out;
  try { out = execFileSync('npx',args,{cwd,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']}); }
  catch (error) {
    // Do not echo raw Wrangler output: even read-only results contain identity links.
    const diagnostic = String(error?.stderr ?? '') + '\n' + String(error?.stdout ?? '');
    const known = ['not authorized','no such table','no such function','near "','syntax error','SQLITE_ERROR','SQLITE_AUTH','authentication','permission','rate limit','timed out'].find(value => diagnostic.toLowerCase().includes(value.toLowerCase()));
    throw new Error('Read-only D1 query failed for '+(test?'testing':'production')+
      (known ? '; diagnostic: '+known : '')+'; Wrangler exit '+(error?.status ?? 'unknown'));
  }
  const results = JSON.parse(out);
  if (!Array.isArray(results) || results.length!==1 || results[0].success!==true || !Array.isArray(results[0].results))
    throw new Error('Unexpected Wrangler result; no comparison generated.');
  return results[0].results;
}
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
    const tables=query(true,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name");
    report.referenceInspection.status='complete';
    for(const {name} of tables) {
      try {
        const refs=query(true,`PRAGMA foreign_key_list(${quote(name)})`).filter(f=>f.table==='player_records' && f.to==='tmid_number');
        if(!refs.length) continue;
        const columns=query(true,`PRAGMA table_info(${quote(name)})`);
        for(const ref of refs) {
          const table_name=name,column_name=ref.from;
          if(!columns.some(c=>c.name==='league_id')) {
            report.directReferenceCounts.push({table_name,column_name,unscoped:true});
            report.referenceInspection.status='partial';
            continue;
          }
          const col=ident(column_name);
          const counts=query(true,`SELECT ${col} AS tmid,COUNT(*) AS count FROM ${ident(name)} WHERE league_id=${quote(league)} AND ${col} IN (${affected.join(',')}) GROUP BY ${col}`);
          for(const c of counts) report.directReferenceCounts.push({table_name,column_name,...c});
        }
      } catch(error) {
        report.referenceInspection.status='partial';
        report.referenceInspection.failedTables.push({table:name,error:error.message});
      }
    }
  } catch(error) {
    report.referenceInspection.status='unavailable';
    report.referenceInspection.error=error.message;
  }
}
report.note='Read-only identity comparison. Reference inspection is optional and covers declared direct foreign keys only; non-FK and embedded references require separate review. No writes performed.';
console.log(JSON.stringify(report,null,2));
