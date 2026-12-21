import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';

const source=path=>readFileSync(new URL('../activity/src/'+path,import.meta.url),'utf8');

test('Scrims tab moves existing setting rows before wiring their save handlers',()=>{
 const admin=source('admin.ts');
 assert.match(admin,/key:'scrims',label:'Scrims'/);
 assert.match(admin,/scrimSettings\.dataset\.adminArea =?\s*'scrims'|scrimSettings\.dataset\.adminArea='scrims'/);
 const move=admin.indexOf("if (key.startsWith('scrim.')) scrimTarget?.append(row)");
 assert(move>=0);
 assert(move<admin.indexOf("row.querySelector<HTMLButtonElement>('[data-save-setting]')?.addEventListener"));
 assert.match(admin,/mountScrimEconomyAdmin\(scrimEconomy,api,'scrims'\)/);
 assert.match(admin,/mountFfaScrimAdmin\(ffaConfig,api\)/);
 assert.match(admin,/mountScrimEconomyAdmin\(sharedEconomy,api,'competition'\)/);
 assert.match(admin,/key === 'scrim\.beta_operational_state' && value === 'unavailable'/);
});

test('all existing operations render exactly once and mounting dispatches no API calls',async()=>{
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.value='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(){}
 }
 const prior=globalThis.document;
 globalThis.document={createElement:tag=>new Element(tag)};
 try{
  const code=stripTypeScriptTypes(source('scrim-economy-admin.ts'));
  const {mountScrimEconomyAdmin}=await import('data:text/javascript,'+encodeURIComponent(code));
  const render=scope=>{
   const section=new Element('section');
   mountScrimEconomyAdmin(section,()=>{throw Error('unexpected API call on mount')},scope);
   return section.children.find(n=>n.tag==='label'&&n.textContent==='Operation ').children[0].children.map(o=>o.value);
  };
  assert.deepEqual(render('scrims'),['validity policy','Elo policy','Elo player initialization','eligibility preview','scrim reconciliation','development review','scoring review','FFA observation review','frozen scrim access preview','scrim interrupted-worker authorization']);
  assert.deepEqual(render('competition'),['player salary','initial salary placement','season rating opening policy','season rating seed','season rating state','EOS settlement readiness','weekly salary snapshot','salary cap assessment','eligibility cache','economic reconciliation plan','historical match accounting','historical salary accounting','match room assignment report','room access policy draft','match pick-ban dry run','match pick-ban team session']);
 }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});

test('FFA dashboard requires load and confirmation, saves typed revision and does not dispatch on mount',async()=>{
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.value='';this.checked=false;this.disabled=false;this.listeners={};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(event,fn){this.listeners[event]=fn;}
  querySelectorAll(tag){return this.children.flatMap(n=>[...(n.tag===tag?[n]:[]),...n.querySelectorAll(tag)]);}
  querySelector(tag){return this.querySelectorAll(tag)[0]??null;}
 }
 const prior=globalThis.document;globalThis.document={createElement:tag=>new Element(tag)};
 try{
  const {mountFfaScrimAdmin}=await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(source('ffa-scrim-admin.ts'))));
  const section=new Element('section'),calls=[];
  const cfg={schema:'zenith.scrim-ffa-configuration.v1',environment:'testing',seasonId:'sandbox-weekend',queueKey:'development',latestRevision:0,latestEffectiveAt:null,latest:null,effective:null,commissioned:false};
  const api=async(path,init)=>{calls.push({path,init});if(!init)return cfg;const input=JSON.parse(init.body);return {...cfg,latestRevision:1,latestEffectiveAt:Math.floor(Date.now()/1000)+10,latest:{revision:1,effectiveAt:Math.floor(Date.now()/1000)+10,maps:input.maps,minScoringRoundsPerMap:input.minScoringRoundsPerMap,scoring:input.scoring}};};
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  mountFfaScrimAdmin(section,api);
  const button=text=>section.querySelectorAll('button').find(b=>b.textContent===text);
  const field=text=>section.querySelectorAll('label').find(n=>n.textContent===text+' ').children[0];
  assert.equal(calls.length,0);assert.equal(button('Save new revision').disabled,true);
  button('Load configuration').onclick();await settle();
  assert.equal(calls.length,1);assert.equal(button('Save new revision').disabled,true);
  for(const [key,value] of [['Map key','map1'],['Trackmania UID','uid1'],['Map name','Map One'],['Minimum scoring rounds per map','2'],['Minimum finishes per player per map','1'],['DNF handling','zero_only'],['DNF time penalty (seconds)','120'],['Reason for change','Beta review']]){
   const f=field(key);f.value=value;f.listeners.input();
  }
  const confirm=field('I confirm this new testing-only revision');confirm.checked=true;confirm.listeners.change();
  assert.equal(button('Save new revision').disabled,false);
  button('Save new revision').onclick();await settle();
  assert.equal(calls.length,2);assert.equal(calls[1].path,'/api/activity/admin/scrims/ffa-configuration');
  assert.deepEqual(JSON.parse(calls[1].init.body),{confirm:true,expectedRevision:0,maps:[{key:'map1',uid:'uid1',name:'Map One'}],reason:'Beta review',minScoringRoundsPerMap:2,scoring:{method:'ffa_map_placement_v1',tieTreatment:'average_time_then_review',dnfTreatment:'zero_only',dnfPenaltyMs:120000,minimumFinishesPerMap:1}});
  assert.equal(button('Save new revision').disabled,true);
 }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});

test('initial placement posts preview only and never enables mutation',async()=>{
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.value='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(){}
 }
 const prior=globalThis.document;globalThis.document={createElement:tag=>new Element(tag)};
 try{
  const {mountScrimEconomyAdmin}=await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(source('scrim-economy-admin.ts'))));
  const calls=[],section=new Element('section');
  mountScrimEconomyAdmin(section,async(path,init)=>{calls.push({path,init});return {status:'candidate'}},'competition');
  const field=label=>section.children.find(n=>n.tag==='label'&&n.textContent===label+' ').children[0];
  const button=label=>section.children.find(n=>n.tag==='button'&&n.textContent===label);
  field('Operation').value='initial salary placement';field('Season ID').value='s1';field('Player TMID number').value='12';field('Operation JSON').value='{"policy":{},"evidence":{}}';
  button('Load current data').onclick();await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/activity/admin/placement/s1/players/12/preview');
  assert.equal(calls[0].init.method,'POST');assert.deepEqual(JSON.parse(calls[0].init.body),{policy:{},evidence:{}});
  assert.equal(button('Submit confirmed operation').disabled,true);
  field('Confirm reviewed operation').checked=true;button('Submit confirmed operation').onclick();await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});

test('season seed reviews via POST preview then confirms distinct write route',async()=>{
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.value='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(){}
 }
 const prior=globalThis.document;globalThis.document={createElement:tag=>new Element(tag)};
 try{
  const {mountScrimEconomyAdmin}=await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(source('scrim-economy-admin.ts'))));
  const calls=[],section=new Element('section');
  mountScrimEconomyAdmin(section,async(path,init)=>{calls.push({path,init});return {status:'candidate'}},'competition');
  const field=label=>section.children.find(n=>n.tag==='label'&&n.textContent===label+' ').children[0];
  const button=label=>section.children.find(n=>n.tag==='button'&&n.textContent===label);
  const settle=()=>new Promise(r=>setImmediate(r));
  field('Operation').value='season rating seed';field('Season ID').value='s1';field('Player TMID number').value='12';field('Operation JSON').value='{"expectedPolicyRevision":1,"evidence":{}}';
  button('Submit confirmed operation').onclick();await settle();assert.equal(calls.length,0);
  button('Load current data').onclick();await settle();
  assert.equal(calls[0].path,'/api/activity/admin/season-rating/s1/players/12/preview');
  assert.equal(calls[0].init.method,'POST');
  field('Operation JSON').value='{"expectedPolicyRevision":1,"expectedRating":1000,"expectedEvidenceSha256":"abc","evidence":{},"reason":"Reviewed"}';
  field('Confirm reviewed operation').checked=true;button('Submit confirmed operation').onclick();await settle();
  assert.equal(calls.length,2);assert.equal(calls[1].path,'/api/activity/admin/season-rating/s1/players/12');
  assert.equal(JSON.parse(calls[1].init.body).confirm,true);
 }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});

test('EOS readiness performs only a GET, never a finalization write',async()=>{
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.value='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(){}
 }
 const prior=globalThis.document;globalThis.document={createElement:tag=>new Element(tag)};
 try{
  const {mountScrimEconomyAdmin}=await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(source('scrim-economy-admin.ts'))));
  const calls=[],section=new Element('section');
  mountScrimEconomyAdmin(section,async(path,init)=>{calls.push({path,init});return {finalizationAvailable:false}},'competition');
  const field=label=>section.children.find(n=>n.tag==='label'&&n.textContent===label+' ').children[0];
  const button=label=>section.children.find(n=>n.tag==='button'&&n.textContent===label);
  field('Operation').value='EOS settlement readiness';field('Season ID').value='s1';
  button('Load current data').onclick();await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,[{path:'/api/activity/admin/season-rating/s1/settlement-readiness',init:undefined}]);
  assert.equal(button('Submit confirmed operation').disabled,true);
  field('Confirm reviewed operation').checked=true;button('Submit confirmed operation').onclick();await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
 }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});
