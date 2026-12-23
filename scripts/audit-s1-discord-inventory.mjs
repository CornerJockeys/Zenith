// Offline comparison only. An inventory match is not authorization to register
// or enable any command; preserve all live-only roots and inspect drift.
import {readFile,stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';

const snowflake=x=>typeof x==='string'&&/^\d{17,20}$/.test(x);
const validName=x=>typeof x==='string'&&x.length>0&&x.length<=100&&!/[\x00-\x1f\x7f]/.test(x);
const invariant=(ok,message)=>{if(!ok)throw Error(message)};
const key=c=>String(c.type)+':'+c.name;
const normalize=x=>Array.isArray(x)?x.map(normalize):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalize(x[k])])):x;
const same=(a,b)=>JSON.stringify(normalize(a))===JSON.stringify(normalize(b));
const optionFields=['description','min_value','max_value','min_length','max_length','channel_types'];
const metadataDefaults={default_member_permissions:null,dm_permission:true,nsfw:false};
const metadataFields=[...Object.keys(metadataDefaults),'contexts','integration_types','handler'];
function shape(c,depth=0){
 invariant(c&&validName(c.name)&&Number.isSafeInteger(c.type)&&c.type>0&&depth<=3,'Invalid command shape');
 const fields={name:c.name,type:c.type};
 for(const name of optionFields)if(Object.hasOwn(c,name))fields[name]=c[name];
 if(depth>0){fields.required=c.required===true;fields.autocomplete=c.autocomplete===true;}
 if(Object.hasOwn(c,'choices')){
  invariant(Array.isArray(c.choices)&&c.choices.length<=25,'Invalid command choices');
  fields.choices=c.choices.map(x=>({name:x.name,value:x.value}));
 }
 if(c.options!==undefined)invariant(Array.isArray(c.options)&&c.options.length<=25,'Invalid command options');
 fields.options=(c.options??[]).map(x=>shape(x,depth+1));
 invariant(new Set(fields.options.map(key)).size===fields.options.length,'Duplicate command options');
 return fields;
}
function index(rows){
 invariant(Array.isArray(rows)&&rows.length<=200,'Invalid command list');
 const result=new Map();
 for(const command of rows){
  shape(command);
  invariant(!result.has(key(command)),'Duplicate command root');
  result.set(key(command),command);
 }
 return result;
}
// Do not claim full permission parity. Discord may supply root metadata that
// the offline definition does not specify. Non-default, unspecified values
// require review; explicit intended fields must match.
function metadataReview(expected,actual){
 return metadataFields.filter(f=>{
  if(Object.hasOwn(expected,f))return !same(expected[f],actual[f]??metadataDefaults[f]);
  if(!Object.hasOwn(actual,f))return false;
  return !Object.hasOwn(metadataDefaults,f)||!same(actual[f],metadataDefaults[f]);
 });
}
const label=c=>({name:c.name,type:c.type});
function compareScope(scope,expected,actual,staged){
 const wanted=index(expected);
 const stageAtScope=staged.filter(s=>s.scope===scope);
 if(actual===null)return {scope,status:'unavailable',expectedCount:wanted.size,stagedExpected:stageAtScope.map(s=>s.name),commands:[]};
 const current=index(actual);
 const commands=[];
 for(const [k,e] of wanted){
  const a=current.get(k);
  if(!a)commands.push({...label(e),status:'missing_expected'});
  else {
   const metadata=metadataReview(e,a),shapeMatches=same(shape(e),shape(a));
   commands.push({...label(e),status:shapeMatches?(metadata.length?'metadata_review':'shape_match'):'definition_drift',...(metadata.length?{metadataReview:metadata}:{})});
  }
 }
 for(const [k,a] of current){
  if(wanted.has(k))continue;
  const stage=staged.find(s=>s.key===k);
  commands.push({...label(a),status:stage?(stage.scope===scope?'staged_present_hold':'staged_wrong_scope'):'live_only_preserve',...(stage?{intendedScope:stage.scope}:{})});
 }
 for(const s of stageAtScope)if(!current.has(s.key))commands.push({name:s.name,type:s.type,status:'staged_absent_hold'});
 return {scope,status:'observed',expectedCount:wanted.size,observedCount:current.size,commands};
}
export function auditDiscordRelease(manifest,observed){
 invariant(manifest?.mode==='offline_inventory'&&manifest.owner==='worker'&&snowflake(manifest.applicationId)&&Array.isArray(manifest.guilds),'Invalid Worker manifest');
 invariant(observed?.mode==='read_only_discord_inventory'&&observed.owner==='worker','Use the Worker read-only inventory');
 invariant(observed.identityVerified===true&&observed.configuredApplicationMatches===true&&observed.applicationId===manifest.applicationId&&observed.interactionEndpoint==='configured','Worker application or HTTP ownership not verified');
 const league=manifest.stagedLeagueCommands?.guildId,staff=manifest.stagedStaffCommands?.guildId;
 const guilds=manifest.guilds.map(g=>g.guildId);
 invariant(guilds.length>=1&&guilds.length<=10&&guilds.every(snowflake)&&new Set(guilds).size===guilds.length&&league!==staff&&guilds.includes(league)&&guilds.includes(staff),'Invalid manifest guild scopes');
 const staged=[];
 for(const [scope,list] of [[league,manifest.stagedDisabledCommands],[league,manifest.stagedLeagueCommands.commands],[staff,manifest.stagedStaffCommands.commands]]){
  for(const c of index(list).values())staged.push({scope,key:key(c),...label(c)});
 }
 invariant(new Set(staged.map(s=>s.key)).size===staged.length,'Duplicate staged command root');
 for(const list of [manifest.globalCommands,...manifest.guilds.map(g=>g.commands)])
  for(const k of index(list).keys())invariant(!staged.some(s=>s.key===k),'Staged command in ordinary registration inventory');
 invariant(Array.isArray(observed.guilds)&&observed.guilds.length<=10&&observed.guilds.every(g=>snowflake(g.guildId))&&new Set(observed.guilds.map(g=>g.guildId)).size===observed.guilds.length,'Invalid observed guild scopes');
 const rows=r=>r?.status===200&&Array.isArray(r.commands)?r.commands:null;
 const scopes=[compareScope('global',manifest.globalCommands,rows(observed.global),staged)];
 for(const g of manifest.guilds){
  const o=observed.guilds.find(r=>r.guildId===g.guildId);
  scopes.push(compareScope(g.guildId,g.commands,o?.accessible===true&&o.accessStatus===200?rows(o.commandInventory):null,staged));
 }
 // An unexpected inspected guild is not permission to reconcile it.
 const unplannedGuilds=observed.guilds.filter(g=>!guilds.includes(g.guildId)).map(g=>g.guildId);
 const clean=scopes.every(s=>s.status==='observed'&&s.commands.every(c=>['shape_match','staged_absent_hold'].includes(c.status)))&&!unplannedGuilds.length;
 return {schema:'zenith.s1.discord-release-audit.v1',status:clean?'shape_match_only':'review_required',registrationAuthorized:false,applicationId:manifest.applicationId,scopes,unplannedGuilds};
}
async function main(){
 const args=process.argv.slice(2);
 invariant(args.length===1,'Usage: node scripts/audit-s1-discord-inventory.mjs <Worker inventory JSON>');
 const file=args[0];
 invariant((await stat(file)).size<=2_000_000,'Inventory file too large');
 const observed=JSON.parse(await readFile(file,'utf8'));
 const script=fileURLToPath(new URL('./register-beta-commands.mjs',import.meta.url));
 const manifest=JSON.parse(execFileSync(process.execPath,[script,'--dry-run'],{encoding:'utf8',maxBuffer:2_000_000}));
 const report=auditDiscordRelease(manifest,observed);
 console.log(JSON.stringify(report,null,2));
 if(report.status!=='shape_match_only')process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 main().catch(e=>{console.error('Offline audit failed: '+(e.message?.startsWith('Usage:')?e.message:'invalid or unverified inventory. No registration performed.'));process.exitCode=1;});
