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
  catch { throw new Error('Read-only D1 query failed for '+(test?'testing':'production')+'; check Wrangler authentication and database binding.'); }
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
// Inventory directly declared foreign-key references. JSON-embedded and
// application-level references are NOT covered by this report.
const refs=query(true,`SELECT m.name AS table_name, f."from" AS column_name
 FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
 WHERE m.type='table' AND f."table"='player_records' AND f."to"='tmid_number'
 ORDER BY m.name,f."from"`);
const ident = s => '"' + String(s).replaceAll('"','""') + '"';
const affected = [...new Set(report.conflicts.flatMap(c=>[c.testDiscordTmid,c.testAccountTmid,c.testOccupantTmid]).filter(Number.isSafeInteger))];
report.directReferenceCounts=[];
if(affected.length) {
  for(const ref of refs) {
    const table=ident(ref.table_name), col=ident(ref.column_name);
    const columns=query(true,`SELECT name FROM pragma_table_info(${quote(ref.table_name)})`);
    if(!columns.some(c=>c.name==='league_id')) {report.directReferenceCounts.push({...ref,unscoped:true});continue;}
    const counts=query(true,`SELECT ${col} AS tmid,COUNT(*) AS count FROM ${table} WHERE league_id=${quote(league)} AND ${col} IN (${affected.join(',')}) GROUP BY ${col}`);
    for(const c of counts) report.directReferenceCounts.push({...ref,...c});
  }
}
report.note='Only declared direct TMID foreign keys counted. Non-FK and embedded references require separate inspection. No writes performed.';
console.log(JSON.stringify(report,null,2));
