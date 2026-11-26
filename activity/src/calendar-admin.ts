import type { ActivityApi } from './admin';
import { readableActionError } from './ui-actions';

type Season={seasonId:string;name:string;status:string};
type Fixture={roundKey:string;division:string;homeTeamKey:string;awayTeamKey:string;matchId?:string};
type Calendar={revision:number;config:{divisions:Array<{key:string}>}|null;publications:Array<{division:string;fixture_count:number}>};
type Preview={status:string;division:string;seed:number;calendarRevision:number;planHash:string|null;publishable:boolean;blockedBy?:string|null;reason?:string;fixtures?:Fixture[];diagnostics?:Array<{teamKey:string;games:number;uniqueOpponents:number;crossConferenceGames:number;home:number;away:number;byes:number}>};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
export function mountCalendarAdmin(section:HTMLElement,api:ActivityApi,seasons:Season[],onChanged:()=>Promise<void>):void {
 const heading=el('h3','Season calendar & fixtures'),description=el('p','Configure competition weeks and division rules, preview a seeded schedule, then explicitly publish it. Dates are Eastern Time; end dates are exclusive.');
 section.append(heading,description);
 const select=el('select'),editor=el('textarea'),division=el('select'),seed=el('input'),status=el('p'),results=el('div');
 const load=el('button','Load calendar'),save=el('button','Save new revision'),preview=el('button','Preview fixtures'),publish=el('button','Publish reviewed fixtures');
 const confirmSave=el('input'),confirmPublish=el('input');
 confirmSave.type=confirmPublish.type='checkbox';
 const buttons=[load,save,preview,publish];buttons.forEach(b=>{b.type='button';b.className='action secondary';});publish.className='action primary';
 editor.rows=16;editor.style.width='100%';editor.setAttribute('aria-label','Calendar configuration JSON');editor.spellcheck=false;
 seed.type='number';seed.min='0';seed.max='4294967295';seed.step='1';seed.value='42';
 status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const label=(text:string,control:HTMLElement)=>{const l=el('label',text+' ');l.append(control);return l;};
 for(const s of seasons){const option=el('option',s.name+' ('+s.status+')');option.value=s.seasonId;select.append(option);}
 select.value=seasons.find(s=>s.status==='active')?.seasonId??seasons[0]?.seasonId??'';
 const top=el('div');top.className='inline-form';top.append(label('Season',select),load);
 const editActions=el('div');editActions.className='inline-form';editActions.append(label('Confirm calendar revision',confirmSave),save);
 const planActions=el('div');planActions.className='inline-form';planActions.append(label('Division',division),label('Seed',seed),preview);
 section.append(top,status,el('p','Advanced configuration (JSON). Set explicit weekly quotas, conference bounds, rivalry requirements and bye limits. No league defaults are assumed.'),editor,editActions,planActions,results,label('Confirm publication of this exact reviewed plan',confirmPublish),publish);
 let snapshot:Calendar|null=null,reviewed:Preview|null=null,loadedSeason='',busy=false,dirty=false;
 function invalidate(){reviewed=null;confirmPublish.checked=false;results.replaceChildren();}
 function controls(){
  const loaded=!!snapshot&&loadedSeason===select.value;
  select.disabled=busy;editor.disabled=busy||!loaded||!!snapshot?.publications.length;
  division.disabled=busy||!loaded;seed.disabled=busy||!loaded;confirmSave.disabled=editor.disabled;
  load.disabled=busy||!select.value;save.disabled=busy||!loaded||!dirty||!confirmSave.checked||!!snapshot?.publications.length;
  preview.disabled=busy||!loaded||dirty||!snapshot?.revision||!division.value;
  confirmPublish.disabled=busy||!reviewed?.publishable;
  publish.disabled=busy||!reviewed?.publishable||!confirmPublish.checked||dirty;
 }
 function endpoint(suffix:string){return '/api/activity/admin/seasons/'+encodeURIComponent(select.value)+'/'+suffix;}
 function post<T>(suffix:string,body:unknown){return api<T>(endpoint(suffix),{method:'POST',body:JSON.stringify(body)});}
 async function action(fn:()=>Promise<void>){if(busy)return;busy=true;controls();try{await fn();}catch(e){status.textContent=readableActionError(e);}finally{busy=false;controls();}}
 async function read(){invalidate();snapshot=null;dirty=false;confirmSave.checked=false;loadedSeason='';division.replaceChildren();editor.value='';const s=select.value;
  const data=await api<Calendar>(endpoint('calendar'));snapshot=data;loadedSeason=s;
  editor.value=JSON.stringify(data.config??{weeks:[],divisions:[]},null,2);
  for(const d of data.config?.divisions??[]){const option=el('option',d.key);option.value=d.key;division.append(option);}
  status.textContent='Calendar revision '+data.revision+(data.publications.length?' · Published: '+data.publications.map(p=>p.division+' ('+p.fixture_count+' fixtures)').join(', ')+'. Calendar locked.':' · Not yet published.');
 }
 select.addEventListener('change',()=>{snapshot=null;loadedSeason='';dirty=false;invalidate();editor.value='';division.replaceChildren();status.textContent='Load the selected season.';controls();});
 load.addEventListener('click',()=>void action(read));
 editor.addEventListener('input',()=>{dirty=true;confirmSave.checked=false;invalidate();controls();});
 for(const control of [division,seed])control.addEventListener('input',()=>{invalidate();controls();});
 for(const control of [confirmSave,confirmPublish])control.addEventListener('change',controls);
 save.addEventListener('click',()=>void action(async()=>{if(!snapshot||!dirty||!confirmSave.checked)return;const config:unknown=JSON.parse(editor.value);await post('calendar',{expectedRevision:snapshot.revision,confirm:true,config});await read();}));
 preview.addEventListener('click',()=>void action(async()=>{if(!snapshot||dirty)return;invalidate();const n=Number(seed.value);if(!seed.value||!Number.isInteger(n)||n<0||n>4294967295)throw Error('Choose an integer seed from 0 to 4294967295.');
  const p=await post<Preview>('fixtures/preview',{expectedRevision:snapshot.revision,division:division.value,seed:n});reviewed=p;
  results.append(el('h4','Preview: '+p.status),el('p',p.blockedBy??p.reason??(p.fixtures?.length??0)+' fixtures'));
  if(p.diagnostics?.length){const table=el('table');const head=el('tr');for(const x of ['Team','Games','Opponents','Cross-conf.','Home','Away','Byes'])head.append(el('th',x));table.append(head);
   for(const d of p.diagnostics){const row=el('tr');for(const x of [d.teamKey,d.games,d.uniqueOpponents,d.crossConferenceGames,d.home,d.away,d.byes])row.append(el('td',String(x)));table.append(row);}const wrap=el('div');wrap.style.overflowX='auto';wrap.append(table);results.append(wrap);}
  if(p.fixtures?.length){const list=el('ul');for(const f of p.fixtures)list.append(el('li',f.roundKey+': '+f.homeTeamKey+' vs '+f.awayTeamKey));results.append(list);}
  status.textContent=p.publishable?'Review the fixture list and confirm publication.':'This preview cannot be published.';
 }));
 publish.addEventListener('click',()=>void action(async()=>{const p=reviewed;if(!p?.publishable||!p.planHash||!confirmPublish.checked||dirty)return;
  await post('fixtures/publish',{expectedRevision:p.calendarRevision,division:p.division,seed:p.seed,planHash:p.planHash,confirm:true});
  await read();status.textContent='Fixture plan published. Original competitive weeks preserved.';await onChanged();
 }));
 controls();if(select.value)void action(read);
}
