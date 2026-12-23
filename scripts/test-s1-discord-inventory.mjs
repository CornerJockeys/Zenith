import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditDiscordRelease} from './audit-s1-discord-inventory.mjs';
const path=name=>fileURLToPath(new URL('./'+name,import.meta.url));
const manifest=JSON.parse(execFileSync(process.execPath,[path('register-beta-commands.mjs'),'--dry-run'],{encoding:'utf8'}));
const league=manifest.stagedLeagueCommands.guildId,staff=manifest.stagedStaffCommands.guildId;
const snapshot=()=>({mode:'read_only_discord_inventory',owner:'worker',identityVerified:true,configuredApplicationMatches:true,applicationId:manifest.applicationId,interactionEndpoint:'configured',
 global:{status:200,commands:structuredClone(manifest.globalCommands)},guilds:manifest.guilds.map(g=>({guildId:g.guildId,accessible:true,accessStatus:200,commandInventory:{status:200,commands:structuredClone(g.commands)}}))});
const scoped=(s,id)=>s.guilds.find(g=>g.guildId===id).commandInventory.commands;
const result=(r,scope,name)=>r.scopes.find(s=>s.scope===scope).commands.find(c=>c.name===name);

test('actual offline manifest, exact command shapes and staged absences never authorize writes',()=>{
 const r=auditDiscordRelease(manifest,snapshot());
 assert.equal(r.status,'shape_match_only');assert.equal(r.registrationAuthorized,false);
 assert.equal(result(r,league,'scrim').status,'staged_absent_hold');
 assert.equal(result(r,league,'stats').status,'staged_absent_hold');
 assert.equal(result(r,staff,'archive').status,'staged_absent_hold');
 assert.equal(result(r,league,'testing').status,'shape_match');
 assert.equal(result(r,'global','launch').status,'shape_match');
});
test('live-only roots, option drift and wrongly scoped staged commands are exposed without suggesting removal',()=>{
 const s=snapshot();
 scoped(s,staff).push(structuredClone(scoped(s,league).find(c=>c.name==='replay')));
 const player=scoped(s,league).find(c=>c.name==='player');
 player.options.find(o=>o.name==='show').options=player.options.find(o=>o.name==='show').options.filter(o=>o.name!=='tmid');
 scoped(s,league).push(structuredClone(manifest.stagedStaffCommands.commands[0]));
 scoped(s,league).push(structuredClone(manifest.stagedDisabledCommands[0]));
 const i=scoped(s,league).findIndex(c=>c.name==='recorder');scoped(s,league).splice(i,1);
 const r=auditDiscordRelease(manifest,s);
 assert.equal(r.status,'review_required');assert.equal(r.registrationAuthorized,false);
 assert.equal(result(r,staff,'replay').status,'live_only_preserve');
 assert.equal(result(r,league,'player').status,'definition_drift');
 assert.equal(result(r,league,'archive').status,'staged_wrong_scope');
 assert.equal(result(r,league,'scrim').status,'staged_present_hold');
 assert.equal(result(r,league,'recorder').status,'missing_expected');
});
test('Discord optional-field defaults normalize; unreviewed root permissions never silently match',()=>{
 const s=snapshot(),p=scoped(s,league).find(c=>c.name==='player');
 const o=p.options.find(o=>o.name==='show').options.find(o=>o.name==='user');o.required=false;o.autocomplete=false;
 p.default_member_permissions=null;p.dm_permission=true;p.nsfw=false;
 assert.equal(result(auditDiscordRelease(manifest,s),league,'player').status,'shape_match');
 p.default_member_permissions='0';p.contexts=[0];
 const r=result(auditDiscordRelease(manifest,s),league,'player');
 assert.equal(r.status,'metadata_review');assert.deepEqual(r.metadataReview,['default_member_permissions','contexts']);
});
test('unreadable or absent guilds remain unavailable, not empty',()=>{
 const s=snapshot();s.guilds.find(g=>g.guildId===league).commandInventory={status:403,commands:null};
 s.guilds=s.guilds.filter(g=>g.guildId!==staff);s.global={status:'unavailable',commands:null};
 const r=auditDiscordRelease(manifest,s);
 assert.equal(r.status,'review_required');assert.ok(r.scopes.every(x=>x.status==='unavailable'&&x.commands.length===0));
});
test('identity mismatch, duplicate roots, staged leak and unknown endpoint fail closed',()=>{
 for(const change of [{identityVerified:false},{configuredApplicationMatches:false},{applicationId:'100000000000000001'},{interactionEndpoint:'unknown'},{owner:'ops'}])
  assert.throws(()=>auditDiscordRelease(manifest,{...snapshot(),...change}),/ownership|Worker read-only/);
 const s=snapshot();scoped(s,league).push(structuredClone(scoped(s,league)[0]));
 assert.throws(()=>auditDiscordRelease(manifest,s),/Duplicate command root/);
 const m=structuredClone(manifest);m.guilds.find(g=>g.guildId===league).commands.push(m.stagedLeagueCommands.commands[0]);
 assert.throws(()=>auditDiscordRelease(m,snapshot()),/Staged command/);
});
test('CLI reads only local inventory, reports review hold and never registers',()=>{
 const dir=mkdtempSync(join(tmpdir(),'zenith-s1-audit-'));
 try{
  const file=join(dir,'snapshot.json'),s=snapshot();writeFileSync(file,JSON.stringify(s));
  let r=spawnSync(process.execPath,[path('audit-s1-discord-inventory.mjs'),file],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).registrationAuthorized,false);
  scoped(s,staff).push({name:'legacy',type:1,description:'legacy'});writeFileSync(file,JSON.stringify(s));
  r=spawnSync(process.execPath,[path('audit-s1-discord-inventory.mjs'),file],{encoding:'utf8'});
  assert.equal(r.status,2);assert.equal(result(JSON.parse(r.stdout),staff,'legacy').status,'live_only_preserve');
 }finally{rmSync(dir,{recursive:true,force:true})}
});
