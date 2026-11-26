import type { ActivityApi } from './admin';
import { readableActionError } from './ui-actions';

type Season={seasonId:string;name:string;status:string};
type Fixture={roundKey:string;division:string;homeTeamKey:string;awayTeamKey:string;matchId?:string};
type Calendar={revision:number;config:{divisions:Array<{key:string}>}|null;publications:Array<{division:string;fixture_count:number}>};
type Backup={backupId:string;label:string;division:string;seed:number;calendarRevision:number;planHash:string};
type Comparison={unchanged:number;onlyLeft:Fixture[];onlyRight:Fixture[]};
type Preview={status:string;division:string;seed:number;calendarRevision:number;planHash:string|null;publishable:boolean;blockedBy?:string|null;reason?:string;fixtures?:Fixture[];diagnostics?:Array<{teamKey:string;games:number;uniqueOpponents:number;crossConferenceGames:number;home:number;away:number;byes:number}>};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
export function mountCalendarAdmin(section:HTMLElement,api:ActivityApi,seasons:Season[],onChanged:()=>Promise<void>):void {
 const heading=el('h3','Season calendar & fixtures'),description=el('p','Configure competition weeks and division rules, preview a seeded schedule, then explicitly publish it. Dates are Eastern Time; end dates are exclusive.');
 section.append(heading,description);
 const select=el('select'),editor=el('textarea'),division=el('select'),seed=el('input'),status=el('p'),results=el('div');
 const load=el('button','Load calendar'),save=el('button','Save new revision'),preview=el('button','Preview fixtures'),publish=el('button','Publish reviewed fixtures');
 const confirmSave=el('input'),confirmPublish=el('input');
 const reroll=el('button','Reroll'),saveBackup=el('button','Save backup'),loadBackup=el('button','Load backup'),compare=el('button','Compare backups'),backupLabel=el('input'),left=el('select'),right=el('select');
 backupLabel.maxLength=100;backupLabel.placeholder='Name this alternative';
 confirmSave.type=confirmPublish.type='checkbox';
 const buttons=[load,save,preview,publish,reroll,saveBackup,loadBackup,compare];buttons.forEach(b=>{b.type='button';b.className='action secondary';});publish.className='action primary';
 editor.rows=16;editor.style.width='100%';editor.setAttribute('aria-label','Calendar configuration JSON');editor.spellcheck=false;
 seed.type='number';seed.min='0';seed.max='4294967295';seed.step='1';seed.value='42';
 status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const label=(text:string,control:HTMLElement)=>{const l=el('label',text+' ');l.append(control);return l;};
 for(const s of seasons){const option=el('option',s.name+' ('+s.status+')');option.value=s.seasonId;select.append(option);}
 select.value=seasons.find(s=>s.status==='active')?.seasonId??seasons[0]?.seasonId??'';
 const top=el('div');top.className='inline-form';top.append(label('Season',select),load);
 const editActions=el('div');editActions.className='inline-form';editActions.append(label('Confirm calendar revision',confirmSave),save);
 const planActions=el('div');planActions.className='inline-form';planActions.append(label('Division',division),label('Seed',seed),preview,reroll);
 const backupActions=el('div');backupActions.className='inline-form';backupActions.append(label('Backup name',backupLabel),saveBackup,label('Saved plan',left),loadBackup,label('Compare with',right),compare);
 section.append(top,status,el('p','Advanced configuration (JSON). Set explicit weekly quotas, conference bounds, rivalry requirements and bye limits. No league defaults are assumed.'),editor,editActions,planActions,backupActions,results,label('Confirm publication of this exact reviewed plan',confirmPublish),publish);
 let snapshot:Calendar|null=null,reviewed:Preview|null=null,loadedSeason='',busy=false,dirty=false;
 function invalidate(){reviewed=null;confirmPublish.checked=false;results.replaceChildren();}
 function controls(){
  const loaded=!!snapshot&&loadedSeason===select.value;
  select.disabled=busy;editor.disabled=busy||!loaded||!!snapshot?.publications.length;
  division.disabled=busy||!loaded;seed.disabled=busy||!loaded;confirmSave.disabled=editor.disabled;
  load.disabled=busy||!select.value;save.disabled=busy||!loaded||!dirty||!confirmSave.checked||!!snapshot?.publications.length;
  preview.disabled=busy||!loaded||dirty||!snapshot?.revision||!division.value;
  reroll.disabled=preview.disabled;saveBackup.disabled=busy||dirty||!reviewed?.planHash||!backupLabel.value.trim();
  left.disabled=right.disabled=busy||!loaded;backupLabel.disabled=busy||!loaded;
  loadBackup.disabled=busy||!loaded||dirty||!left.value;compare.disabled=busy||!loaded||dirty||!left.value||!right.value||left.value===right.value;
  confirmPublish.disabled=busy||!reviewed?.publishable;
  publish.disabled=busy||!reviewed?.publishable||!confirmPublish.checked||dirty;
 }
 function endpoint(suffix:string){return '/api/activity/admin/seasons/'+encodeURIComponent(select.value)+'/'+suffix;}
 function post<T>(suffix:string,body:unknown){return api<T>(endpoint(suffix),{method:'POST',body:JSON.stringify(body)});}
 async function action(fn:()=>Promise<void>){if(busy)return;busy=true;controls();try{await fn();}catch(e){status.textContent=readableActionError(e);}finally{busy=false;controls();}}
 async function readBackups(){
  const data=await api<{backups:Backup[]}>(endpoint('fixtures/backups'));
  for(const select of [left,right]){const previous=select.value;select.replaceChildren(el('option','Choose backup'));select.options[0].value='';for(const b of data.backups){const option=el('option',b.label+' · '+b.division+' · seed '+b.seed+' · revision '+b.calendarRevision);option.value=b.backupId;select.append(option);}select.value=previous;if(select.selectedIndex<0)select.selectedIndex=0;}
 }
 async function read(){invalidate();snapshot=null;dirty=false;confirmSave.checked=false;loadedSeason='';division.replaceChildren();editor.value='';const s=select.value;
  const data=await api<Calendar>(endpoint('calendar'));snapshot=data;loadedSeason=s;
  editor.value=JSON.stringify(data.config??{weeks:[],divisions:[]},null,2);
  for(const d of data.config?.divisions??[]){const option=el('option',d.key);option.value=d.key;division.append(option);}
  await readBackups();
  status.textContent='Calendar revision '+data.revision+(data.publications.length?' · Published: '+data.publications.map(p=>p.division+' ('+p.fixture_count+' fixtures)').join(', ')+'. Calendar locked.':' · Not yet published.');
 }
 select.addEventListener('change',()=>{snapshot=null;loadedSeason='';dirty=false;invalidate();editor.value='';division.replaceChildren();left.replaceChildren();right.replaceChildren();status.textContent='Load the selected season.';controls();});
 load.addEventListener('click',()=>void action(read));
 editor.addEventListener('input',()=>{dirty=true;confirmSave.checked=false;invalidate();controls();});
 for(const control of [division,seed])control.addEventListener('input',()=>{invalidate();controls();});
 for(const control of [confirmSave,confirmPublish])control.addEventListener('change',controls);
 save.addEventListener('click',()=>void action(async()=>{if(!snapshot||!dirty||!confirmSave.checked)return;const config:unknown=JSON.parse(editor.value);await post('calendar',{expectedRevision:snapshot.revision,confirm:true,config});await read();}));
 function renderPreview(p:Preview){
  invalidate();reviewed=p;
  results.append(el('h4','Preview: '+p.status),el('p',p.blockedBy??p.reason??(p.fixtures?.length??0)+' fixtures'));
  if(p.diagnostics?.length){const table=el('table');const head=el('tr');for(const x of ['Team','Games','Opponents','Cross-conf.','Home','Away','Byes'])head.append(el('th',x));table.append(head);
   for(const d of p.diagnostics){const row=el('tr');for(const x of [d.teamKey,d.games,d.uniqueOpponents,d.crossConferenceGames,d.home,d.away,d.byes])row.append(el('td',String(x)));table.append(row);}const wrap=el('div');wrap.style.overflowX='auto';wrap.append(table);results.append(wrap);}
  if(p.fixtures?.length){const list=el('ul');for(const f of p.fixtures)list.append(el('li',f.roundKey+': '+f.homeTeamKey+' vs '+f.awayTeamKey));results.append(list);}
  status.textContent=p.publishable?'Review the fixture list and confirm publication.':'This preview cannot be published.';
 }
 async function runPreview(){
  if(!snapshot||dirty)return;invalidate();const n=Number(seed.value);if(!seed.value||!Number.isInteger(n)||n<0||n>4294967295)throw Error('Choose an integer seed from 0 to 4294967295.');
  renderPreview(await post<Preview>('fixtures/preview',{expectedRevision:snapshot.revision,division:division.value,seed:n}));
 }
 preview.addEventListener('click',()=>void action(runPreview));
 reroll.addEventListener('click',()=>void action(async()=>{seed.value=String(crypto.getRandomValues(new Uint32Array(1))[0]);await runPreview();}));
 backupLabel.addEventListener('input',controls);left.addEventListener('change',controls);right.addEventListener('change',controls);
 saveBackup.addEventListener('click',()=>void action(async()=>{const p=reviewed;if(!p?.planHash||dirty)return;
  const b=await post<Backup>('fixtures/backups',{expectedRevision:p.calendarRevision,division:p.division,seed:p.seed,planHash:p.planHash,label:backupLabel.value.trim()});
  await readBackups();left.value=b.backupId;status.textContent='Backup saved: '+b.label;
 }));
 loadBackup.addEventListener('click',()=>void action(async()=>{if(!left.value||dirty)return;const p=await post<Preview>('fixtures/backup-load',{backupId:left.value});division.value=p.division;seed.value=String(p.seed);renderPreview(p);}));
 compare.addEventListener('click',()=>void action(async()=>{if(!left.value||!right.value||left.value===right.value)return;invalidate();const diff=await post<Comparison>('fixtures/backup-compare',{leftId:left.value,rightId:right.value});results.append(el('h4','Backup comparison'),el('p',diff.unchanged+' identical fixtures; '+diff.onlyLeft.length+' only in first; '+diff.onlyRight.length+' only in second.'));
  for(const [label,fixtures] of [['First only',diff.onlyLeft],['Second only',diff.onlyRight]] as const){results.append(el('h4',label));const list=el('ul');for(const f of fixtures)list.append(el('li',f.roundKey+': '+f.homeTeamKey+' vs '+f.awayTeamKey));results.append(list);}
  status.textContent='Comparison only. Load a plan to review it before publication.';
 }));
 publish.addEventListener('click',()=>void action(async()=>{const p=reviewed;if(!p?.publishable||!p.planHash||!confirmPublish.checked||dirty)return;
  await post('fixtures/publish',{expectedRevision:p.calendarRevision,division:p.division,seed:p.seed,planHash:p.planHash,confirm:true});
  await read();status.textContent='Fixture plan published. Original competitive weeks preserved.';await onChanged();
 }));
 controls();if(select.value)void action(read);
}
