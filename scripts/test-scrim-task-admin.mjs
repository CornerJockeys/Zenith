import assert from 'node:assert/strict';
import {mountScrimEconomyAdmin} from '../activity/src/scrim-economy-admin.ts';

// Small DOM fixture for task navigation, scope changes and explicit review
// confirmation. The normal Activity typecheck/build remains separate.
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.style={};this.attributes={};this.listeners={};this.value='';this._text='';this.hidden=false;this.disabled=false;}
 append(...nodes){for(const node of nodes){if(node.parent)node.parent.children=node.parent.children.filter(n=>n!==node);node.parent=this;this.children.push(node);}if(this.tagName==='select'&&this.children.length&&!this.children.some(n=>n.value===this.value))this.value=this.children[0].value;}
 replaceChildren(...nodes){for(const node of this.children)node.parent=null;this.children=[];this._text='';this.append(...nodes);}
 set textContent(s){this._text=String(s??'');this.children=[];}
 get textContent(){return this._text+this.children.map(n=>n.textContent).join('');}
 get childNodes(){return this.children;}
 setAttribute(k,v){this.attributes[k]=v;}
 addEventListener(k,fn){this.listeners[k]=fn;}
 querySelectorAll(tag){return this.children.flatMap(n=>[...(n.tagName===tag?[n]:[]),...n.querySelectorAll(tag)]);}
}
class Select extends Element {constructor(){super('select');}}
globalThis.HTMLSelectElement=Select;
globalThis.document={createElement:tag=>tag==='select'?new Select():new Element(tag)};
const host=new Element('section'),calls=[];
const evidence={ready:true,review:null,previewHash:'a'.repeat(64),preview:{evidenceRevision:3,scrimId:'scrim-one'},blockers:[],competitiveCreditAllowed:false};
const api=async(path,init)=>{calls.push({path,init});if(init?.method==='POST')return {status:'reviewed',competitiveCreditAllowed:false};if(path.endsWith('/development-review'))return evidence;return {latest:null,effective:null};};
const wait=()=>new Promise(resolve=>setImmediate(resolve));
const visible=n=>!n.hidden&&(!n.parent||visible(n.parent));
const button=label=>host.querySelectorAll('button').find(n=>n.textContent===label);
const label=title=>host.querySelectorAll('label').find(n=>n._text.trim()===title&&visible(n));
const set=(name,value)=>{const n=label(name).children[0];n.value=value;n.listeners.input?.();return n;};
mountScrimEconomyAdmin(host,api,'scrims',[{seasonId:'s1',name:'Season One',status:'active'}]);
assert.ok(button('Queue rules'));assert.ok(button('Review a scrim'));assert.ok(button('Ratings & eligibility'));assert.ok(button('Advanced recovery'));
assert.equal(label('Season').children[0].value,'s1');
const choices=()=>host.querySelectorAll('select').find(n=>n.parent?._text.trim()==='Task').children.map(n=>n.value);
assert.deepEqual(choices(),['validity policy']);
assert.ok(label('Queue key'));assert.equal(label('Scrim ID'),undefined);assert.equal(label('Player TMID (number only)'),undefined);
assert.equal(calls.length,0,'No read or mutation until requested');
set('Queue key','development');set('Scrim kind','development');button('Load queue validity rules').onclick();await wait();
assert.equal(calls[0].path,'/api/activity/admin/scrim-validity/s1/development/development');assert.match(host.textContent,/No policy recorded/);
button('Review a scrim').onclick();assert.deepEqual(choices(),['scrim reconciliation','development review','scoring review','FFA observation review']);assert.equal(label('Queue key'),undefined);assert.ok(label('Scrim ID'));
set('Task','development review');set('Scrim ID','scrim-one');button('Load evidence for review').onclick();await wait();
assert.equal(calls[1].path,'/api/activity/admin/scrims/scrim-one/development-review');
const accept=button('Record development-only review');assert.equal(accept.disabled,false);assert.equal(visible(accept),true);
accept.onclick();await wait();assert.equal(calls.length,2,'Cannot save without the two attestations and reason');
label('Review reason').children[0].value='Reviewed independent evidence';
label('I reviewed independent recordings and evidence').children[0].checked=true;
label('I confirm this is development-only and awards no competitive credit').children[0].checked=true;
accept.onclick();await wait();assert.equal(calls.length,3);
assert.deepEqual(JSON.parse(calls[2].init.body),{confirm:true,attestIndependentEvidence:true,attestDevelopmentOnly:true,expectedRevision:3,previewHash:'a'.repeat(64),reason:'Reviewed independent evidence'});
assert.equal(visible(accept),false);
button('Ratings & eligibility').onclick();assert.deepEqual(choices(),['Elo policy','Elo player initialization','eligibility preview']);assert.ok(label('Season'));assert.equal(label('Scrim ID'),undefined);assert.equal(calls.length,3);
button('Advanced recovery').onclick();assert.deepEqual(choices(),['frozen scrim access preview','scrim interrupted-worker authorization']);assert.ok(label('Access policy ID'));assert.ok(label('Policy revision'));assert.equal(calls.length,3);
button('Review a scrim').onclick();set('Task','FFA observation review');set('Scrim ID','ffa-one');
button('Load ffa observation review').onclick();await wait();
assert.equal(calls[3].path,'/api/activity/admin/scrims/ffa-one/ffa-observation-review/preview');
assert.deepEqual(calls[3].init,{method:'POST',body:'{}'});
const submit=button('Submit confirmed operation');
submit.onclick();await wait();assert.equal(calls.length,4,'FFA observation must be explicitly confirmed');
label('Operation JSON').children[0].value=JSON.stringify({previewHash:'a'.repeat(64),expectedRevision:3,reason:'Reviewed independent FFA evidence',attestIndependentReview:true,attestNoCredit:true});
label('Confirm reviewed operation').children[0].checked=true;
submit.onclick();await wait();
assert.equal(calls[4].path,'/api/activity/admin/scrims/ffa-one/ffa-observation-review');
assert.deepEqual(JSON.parse(calls[4].init.body),{previewHash:'a'.repeat(64),expectedRevision:3,reason:'Reviewed independent FFA evidence',attestIndependentReview:true,attestNoCredit:true,confirm:true});
console.log('Scrim task navigation, scoped reads, and explicitly confirmed no-credit review passed.');
