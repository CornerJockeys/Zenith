import type {ActivityApi} from './admin';
type MapEntry={key:string;uid:string;name:string};
type Scoring={method:'ffa_map_placement_v1';dnfTreatment:string;dnfPenaltyMs:number;tieTreatment:'average_time_then_review';minimumFinishesPerMap:number};
type Revision={revision:number;effectiveAt:number;maps:MapEntry[];minScoringRoundsPerMap:number;scoring:Scoring};
type Config={schema:'zenith.scrim-ffa-configuration.v1';environment:'testing';seasonId:'sandbox-weekend';queueKey:'development';latestRevision:number;latestEffectiveAt:number|null;latest:Revision|null;effective:Revision|null;commissioned:boolean};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const label=(text:string,control:HTMLElement)=>{const n=el('label',text+' ');n.append(control);return n;};
const button=(text:string)=>{const n=el('button',text);n.type='button';n.className='action secondary';return n;};
const number=(min:number,max:number)=>{const n=el('input');n.type='number';n.min=String(min);n.max=String(max);n.step='1';n.required=true;return n;};
const path='/api/activity/admin/scrims/ffa-configuration';
export function mountFfaScrimAdmin(section:HTMLElement,api:ActivityApi){
 const load=button('Load configuration'),save=button('Save new revision'),add=button('Add map'),mapList=el('div'),status=el('p'),summary=el('p'),minRounds=number(1,1000),minFinishes=number(0,512),penalty=number(0,120),dnf=el('select'),reason=el('textarea'),confirm=el('input');
 const inputs=[minRounds,minFinishes,penalty,dnf,reason];
 const mapRows:{node:HTMLElement;key:HTMLInputElement;uid:HTMLInputElement;name:HTMLInputElement}[]=[];
 let loaded:Config|null=null,busy=false;
 status.setAttribute('role','status');summary.textContent='Load the isolated queue settings before editing.';confirm.type='checkbox';reason.maxLength=500;reason.rows=2;
 for(const [value,title] of [['','Choose DNF treatment'],['zero_only','DNF must score zero'],['reported_points','Use reported DNF points'],['reject','Reject DNF (review required)']]){const o=el('option',title);o.value=value;dnf.append(o);}
 const refresh=()=>{
  save.disabled=busy||!loaded||!confirm.checked||(loaded.latestEffectiveAt??0)>Math.floor(Date.now()/1000);
  load.disabled=busy;add.disabled=busy||!loaded||mapRows.length>=32;
  for(const n of [...inputs,confirm])n.disabled=busy||!loaded;
  for(const row of mapRows){for(const n of [row.key,row.uid,row.name])n.disabled=busy||!loaded;row.node.querySelectorAll('button').forEach(b=>b.disabled=busy||!loaded);}
 };
 const dirty=()=>{confirm.checked=false;refresh();};
 const renderRows=()=>mapList.replaceChildren(...mapRows.map((r,i)=>{const h=r.node.querySelector('h4');if(h)h.textContent='Map '+(i+1);return r.node;}));
 const appendMap=(m:MapEntry)=>{
  const node=el('div'),key=el('input'),uid=el('input'),name=el('input'),up=button('Move up'),down=button('Move down'),remove=button('Remove');
  node.className='config-row';key.maxLength=120;uid.maxLength=120;name.maxLength=160;key.value=m.key;uid.value=m.uid;name.value=m.name;
  const row={node,key,uid,name};
  const move=(delta:number)=>{if(busy)return;const i=mapRows.indexOf(row),j=i+delta;if(j<0||j>=mapRows.length)return;mapRows.splice(i,1);mapRows.splice(j,0,row);renderRows();dirty();};
  up.onclick=()=>move(-1);down.onclick=()=>move(1);remove.onclick=()=>{if(busy)return;mapRows.splice(mapRows.indexOf(row),1);renderRows();dirty();};
  for(const n of [key,uid,name])n.addEventListener('input',dirty);
  node.append(el('h4'),label('Map key',key),label('Trackmania UID',uid),label('Map name',name),up,down,remove);mapRows.push(row);renderRows();dirty();
 };
 const show=(data:Config)=>{
  if(data?.schema!=='zenith.scrim-ffa-configuration.v1'||data.environment!=='testing'||data.seasonId!=='sandbox-weekend'||data.queueKey!=='development'||!Number.isSafeInteger(data.latestRevision))throw Error('Unexpected configuration response.');
  loaded=data;mapRows.splice(0);renderRows();
  const r=data.latest;
  summary.textContent='Testing only · 4 players · no competitive credit. FFA service '+(data.commissioned?'enabled':'disabled')+'. Latest revision: '+data.latestRevision+'. Effective FFA revision: '+(data.effective?.revision??'none')+(data.latestEffectiveAt&&data.latestEffectiveAt>Date.now()/1000?' · revision pending; reload shortly.':'.')+(data.latestRevision&&!r?' Previous validity policy has no dashboard map configuration.':'');
  minRounds.value=r?String(r.minScoringRoundsPerMap):'';minFinishes.value=r?String(r.scoring.minimumFinishesPerMap):'';penalty.value=r?String(r.scoring.dnfPenaltyMs/1000):'';dnf.value=r?.scoring.dnfTreatment??'';
  if(r)for(const m of r.maps)appendMap(m);else appendMap({key:'',uid:'',name:''});
  reason.value='';confirm.checked=false;refresh();
 };
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;busy=true;refresh();status.textContent='Working…';try{await fn();}catch(e){loaded=null;confirm.checked=false;status.textContent=(e instanceof Error?e.message:'Configuration unavailable.')+' Reload before retrying.';}finally{busy=false;refresh();}};
 load.onclick=()=>void run(async()=>{show(await api<Config>(path));status.textContent='Configuration loaded.';});
 add.onclick=()=>{if(!busy&&loaded&&mapRows.length<32)appendMap({key:'',uid:'',name:''});};
 for(const n of inputs)n.addEventListener('input',dirty);
 confirm.addEventListener('change',refresh);
 save.onclick=()=>void run(async()=>{
  if(!loaded||!confirm.checked)throw Error('Load and confirm the reviewed revision.');
  const value=(n:HTMLInputElement)=>{if(!n.value.trim()||!Number.isSafeInteger(Number(n.value))||Number(n.value)<Number(n.min)||Number(n.value)>Number(n.max))throw Error('Enter valid scoring limits.');return Number(n.value);};
  const maps=mapRows.map(r=>({key:r.key.value.trim(),uid:r.uid.value.trim(),name:r.name.value.trim()}));
  if(!maps.length||maps.some(m=>!m.key||!m.uid||!m.name)||!dnf.value||!reason.value.trim())throw Error('Complete the map pool, DNF rule and reason.');
  const dnfPenaltyMs=value(penalty)*1000;
  if(dnf.value==='reject'&&dnfPenaltyMs!==0)throw Error('Reject DNF requires a zero time penalty.');
  const body={confirm:true,expectedRevision:loaded.latestRevision,maps,reason:reason.value.trim(),minScoringRoundsPerMap:value(minRounds),scoring:{method:'ffa_map_placement_v1',tieTreatment:'average_time_then_review',dnfTreatment:dnf.value,dnfPenaltyMs,minimumFinishesPerMap:value(minFinishes)}};
  show(await api<Config>(path,{method:'POST',body:JSON.stringify(body)}));status.textContent='New revision saved. Reload to verify it is effective.';
 });
 section.replaceChildren(el('h3','Free-for-all configuration'),el('p','Configure the isolated four-player scrim queue. Map order is frozen at registration. Saving a revision does not enable admission, award Elo or grant eligibility.'),summary,load,el('h4','Ordered map pool'),mapList,add,el('h4','Scoring'),el('p','Map placements use reported round points, with average run time as the tie-breaker. Exact or unconfirmed ties require review.'),label('Minimum scoring rounds per map',minRounds),label('Minimum finishes per player per map',minFinishes),label('DNF handling',dnf),label('DNF time penalty (seconds)',penalty),label('Reason for change',reason),label('I confirm this new testing-only revision',confirm),save,status);
 refresh();
}
