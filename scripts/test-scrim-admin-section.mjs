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
  assert.deepEqual(render('scrims'),['validity policy','Elo policy','Elo player initialization','eligibility preview','scrim reconciliation','development review','scoring review','frozen scrim access preview','scrim interrupted-worker authorization']);
  assert.deepEqual(render('competition'),['player salary','weekly salary snapshot','salary cap assessment','eligibility cache','economic reconciliation plan','historical match accounting','historical salary accounting','match room assignment report','room access policy draft','match pick-ban dry run','match pick-ban team session']);
 }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});
