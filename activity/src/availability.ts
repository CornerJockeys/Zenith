import type {ActivityApi} from './admin';
type Week={weekKey:string;startsAt:number;endsAt:number;kind:string};
type Calendar={calendarRevision:number;weeks:Week[];divisions?:string[]};
type Slot={startAt:number;state:1|2};
type Report={revision:number;slots:Slot[];updatedAt:number};
type Mine={calendarRevision:number;window:Week;report:Report|null};
type Cell={startAt:number;available:number;preferred:number;submitted:number;roster:number};
type Team={window:Week;cells:Cell[];missingTmids:number[];roster:{tmidNumber:number;name:string}[]};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,value?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
const dayLabel=new Intl.DateTimeFormat(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'});
const timeLabel=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'short'});
const date=(n:number)=>new Date(n*1000);
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const endpoint=(scope:string,params:Record<string,string>)=>'/api/activity/availability/'+scope+'?'+new URLSearchParams(params);
const button=(label:string)=>{const b=el('button',label);b.type='button';b.className='mini-action';return b;};
function choices(select:HTMLSelectElement,options:{value:string;label:string}[],preferred?:string){
 select.replaceChildren(...options.map(o=>{const n=el('option',o.label);n.value=o.value;return n;}));
 if(preferred&&options.some(o=>o.value===preferred))select.value=preferred;
}
const label=(title:string,input:HTMLElement)=>{const n=el('label',title+' ');n.append(input);return n;};
function localDays(window:Week){
 const days=new Map<string,number[]>();
 for(let start=window.startsAt;start<window.endsAt;start+=1800){
  const key=dayLabel.format(date(start));const values=days.get(key)??[];values.push(start);days.set(key,values);
 }
 return days;
}
const weekOptions=(calendar:Calendar)=>calendar.weeks.map(w=>({value:w.weekKey,label:w.weekKey+' · '+dayLabel.format(date(w.startsAt))+' – '+dayLabel.format(date(w.endsAt-1))}));
const errorText=(e:unknown)=>e instanceof Error?e.message:'Unavailable';
export function mountMyAvailability(host:HTMLElement,api:ActivityApi,seasonId:string){
 const week=el('select'),day=el('select'),status=el('p'),grid=el('div'),save=button('Save availability'),clear=button('Clear this day'),all=button('Mark this day available');
 grid.className='availability-grid';status.setAttribute('role','status');
 host.replaceChildren(el('h3','My availability'),el('p','Times shown in '+zone+'. Select a time to cycle unavailable, available and preferred. Save an empty report if no times work.'),label('Week',week),label('Day',day),status,grid,all,clear,save);
 let seq=0,mine:Mine|null=null,slots=new Map<number,1|2>(),days=new Map<string,number[]>(),dirty=false,saving=false;
 const params=()=>({seasonId,weekKey:week.value});
 const setBusy=(busy:boolean)=>{week.disabled=busy;day.disabled=busy;save.disabled=busy||!mine;all.disabled=busy||!mine;clear.disabled=busy||!mine;};
 const paint=()=>{
  grid.replaceChildren();
  for(const start of days.get(day.value)??[]){
   const state=slots.get(start)??0;
   const btn=button(timeLabel.format(date(start))+' · '+(['Unavailable','Available','Preferred'][state]));
   btn.dataset.availabilityState=String(state);btn.disabled=saving;btn.setAttribute('aria-pressed',String(state!==0));
   btn.onclick=()=>{if(saving)return;if(state===0)slots.set(start,1);else if(state===1)slots.set(start,2);else slots.delete(start);dirty=true;paint();};grid.append(btn);
  }
 };
 const load=async()=>{
  const id=++seq;mine=null;dirty=false;setBusy(true);grid.replaceChildren();status.textContent='Loading availability…';
  try{
   const data=await api<Mine>(endpoint('mine',params()));if(id!==seq||!host.isConnected)return;
   mine=data;slots=new Map((data.report?.slots??[]).map(s=>[s.startAt,s.state]));days=localDays(data.window);
   choices(day,[...days.keys()].map(key=>({value:key,label:key})));
   status.textContent=data.report?'Saved report loaded.':'No report submitted for this week.';paint();setBusy(false);
  }catch(e){if(id===seq){status.textContent='Could not load availability: '+errorText(e);setBusy(false);}}
 };
 let selectedWeek='';
 week.onchange=()=>{if(dirty&&!window.confirm('Discard unsaved availability changes?')){week.value=selectedWeek;return;}selectedWeek=week.value;void load();};
 day.onchange=paint;
 all.onclick=()=>{for(const start of days.get(day.value)??[])slots.set(start,1);dirty=true;paint();};
 clear.onclick=()=>{for(const start of days.get(day.value)??[])slots.delete(start);dirty=true;paint();};
 save.onclick=async()=>{
  if(!mine||saving)return;const snapshot=mine;const id=seq;saving=true;setBusy(true);paint();status.textContent='Saving…';
  try{
   const data=await api<Mine>(endpoint('mine',params()),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({calendarRevision:snapshot.calendarRevision,expectedRevision:snapshot.report?.revision??0,slots:[...slots].map(([startAt,state])=>({startAt,state}))})});
   if(id!==seq||!host.isConnected)return;mine=data;dirty=false;status.textContent='Availability saved.';
  }catch(e){if(id===seq)status.textContent='Not saved: '+errorText(e)+'. If the revision changed, reopen this panel before retrying.';}
  finally{saving=false;if(id===seq){setBusy(false);paint();}}
 };
 setBusy(true);
 void (async()=>{try{
  const calendar=await api<Calendar>(endpoint('mine',{seasonId}));if(!host.isConnected)return;
  choices(week,weekOptions(calendar));if(!week.value){status.textContent='No upcoming configured competition weeks.';return;}
  selectedWeek=week.value;await load();
 }catch(e){status.textContent='Availability unavailable: '+errorText(e);}})();
}
export function mountTeamAvailability(host:HTMLElement,api:ActivityApi,seasonId:string,franchiseKey:string){
 const week=el('select'),division=el('select'),day=el('select'),status=el('p'),grid=el('div'),refresh=button('Refresh');
 grid.className='availability-grid';status.setAttribute('role','status');host.replaceChildren(el('h3','Team availability'),el('p','Local time: '+zone+'. Player reports are advisory; they do not schedule matches.'),label('Week',week),label('Division',division),label('Day',day),refresh,status,grid);
 let seq=0,days=new Map<string,number[]>(),cells=new Map<number,Cell>();
 const paint=()=>{
  grid.replaceChildren();
  for(const start of days.get(day.value)??[]){
   const c=cells.get(start);if(!c)continue;
   const tile=el('div',timeLabel.format(date(start))+' · '+c.available+'/'+c.roster+(c.preferred?' ('+c.preferred+' preferred)':''));
   tile.className='availability-cell';tile.style.backgroundColor='rgba(44, 171, 117, '+(c.roster?c.available/c.roster*.55:0)+')';grid.append(tile);
  }
 };
 const load=async()=>{
  const id=++seq;grid.replaceChildren();status.textContent='Loading team availability…';
  try{
   const data=await api<Team>(endpoint('team',{seasonId,franchiseKey,weekKey:week.value,division:division.value}));
   if(id!==seq||!host.isConnected)return;
   days=localDays(data.window);cells=new Map(data.cells.map(c=>[c.startAt,c]));choices(day,[...days.keys()].map(key=>({value:key,label:key})),day.value);
   const missing=data.roster.filter(p=>data.missingTmids.includes(p.tmidNumber)).map(p=>p.name);
   status.textContent=(data.roster.length-missing.length)+' of '+data.roster.length+' players submitted.'+(missing.length?' Missing: '+missing.join(', '):'');paint();
  }catch(e){if(id===seq)status.textContent='Team availability unavailable: '+errorText(e);}
 };
 week.onchange=division.onchange=refresh.onclick=()=>void load();day.onchange=paint;
 void(async()=>{try{
  const calendar=await api<Calendar>(endpoint('team',{seasonId,franchiseKey}));if(!host.isConnected)return;
  choices(week,weekOptions(calendar));choices(division,(calendar.divisions??[]).map(d=>({value:d,label:d})));
  if(!week.value||!division.value){status.textContent='No authorized divisions or configured upcoming weeks.';return;}await load();
 }catch(e){status.textContent='Team availability unavailable: '+errorText(e);}})();
}


type FixtureAvailability={
 matchId:string;teamKey:string;canSubmit:boolean;window:Week;calendarRevision:number;scheduleVersion:number;
 own:{revision:number;slots:Slot[];submittedAt:number}|null;opponentSubmitted:boolean;homeRevision:number;awayRevision:number;
 overlap:{state:'awaiting_submissions'|'no_overlap'|'overlap';starts:number[]};
};
export function mountFixtureAvailability(host:HTMLElement,api:ActivityApi,matchId:string,teamKey:string,onProposed:()=>Promise<void>){
 const path=endpoint('fixtures/'+encodeURIComponent(matchId),{teamKey});
 const day=el('select'),grid=el('div'),status=el('p'),overlapStatus=el('p'),candidate=el('select');
 const all=button('Mark day available'),clear=button('Clear day'),submit=button('Confirm team availability'),propose=button('Propose selected time'),refresh=button('Refresh');
 status.setAttribute('role','status');grid.className='availability-grid';
 host.replaceChildren(el('p','Team-confirmed times for this fixture. All times are in '+zone+'. Player reports are advisory; confirm only times your team can actually play.'),status,label('Day',day),grid,all,clear,submit,refresh,overlapStatus,label('Common start time',candidate),propose);
 let data:FixtureAvailability|null=null,days=new Map<string,number[]>(),slots=new Map<number,1|2>(),busy=false,dirty=false;
 const paint=()=>{
  grid.replaceChildren();
  for(const start of days.get(day.value)??[]){
   const selected=slots.has(start);const b=button(timeLabel.format(date(start))+' · '+(selected?'Available':'Unavailable'));
   b.dataset.availabilityState=selected?'1':'0';b.disabled=busy||!data?.canSubmit;b.setAttribute('aria-pressed',String(selected));
   b.onclick=()=>{if(selected)slots.delete(start);else slots.set(start,1);dirty=true;paint();};grid.append(b);
  }
  day.disabled=busy||!data;all.disabled=clear.disabled=submit.disabled=busy||!data?.canSubmit;
  candidate.disabled=propose.disabled=busy||dirty||!data?.canSubmit||!data.overlap.starts.length;refresh.disabled=busy;
  overlapStatus.textContent=dirty?'Save your changed availability before proposing a time.':!data?'':data.overlap.state==='awaiting_submissions'?'Waiting for both teams to submit.':data.overlap.state==='no_overlap'?'No common 60-minute window. Revise availability or coordinate with your opponent.':'Choose a common start; both teams must accept the same proposal before it becomes official.';
 };
 const apply=(d:FixtureAvailability)=>{
  data=d;dirty=false;slots=new Map((d.own?.slots??[]).map(s=>[s.startAt,s.state]));days=localDays(d.window);
  choices(day,[...days.keys()].map(key=>({value:key,label:key})),day.value);
  choices(candidate,d.overlap.starts.map(t=>({value:String(t),label:dayLabel.format(date(t))+' '+timeLabel.format(date(t))})));
  status.textContent=(d.own?'Team report saved (revision '+d.own.revision+').':'Your team has not submitted.')+' '+(d.opponentSubmitted?'Opponent submitted.':'Opponent has not submitted.')+(d.canSubmit?'':' Read only.');
 };
 const load=async()=>{
  if(busy)return;if(dirty&&!window.confirm('Discard unsaved team availability?'))return;
  busy=true;paint();status.textContent='Loading…';
  try{apply(await api<FixtureAvailability>(path));}catch(e){status.textContent='Could not load team availability: '+errorText(e);}
  finally{busy=false;paint();}
 };
 day.onchange=paint;refresh.onclick=()=>void load();
 all.onclick=()=>{for(const t of days.get(day.value)??[])slots.set(t,1);dirty=true;paint();};
 clear.onclick=()=>{for(const t of days.get(day.value)??[])slots.delete(t);dirty=true;paint();};
 submit.onclick=async()=>{
  if(!data?.canSubmit||busy||!window.confirm(slots.size?'Submit these times on behalf of '+teamKey+'?':'Confirm that your team has no available time slots?'))return;
  busy=true;paint();try{
   apply(await api<FixtureAvailability>(path,{method:'PUT',body:JSON.stringify({confirm:true,expectedRevision:data.own?.revision??0,calendarRevision:data.calendarRevision,scheduleVersion:data.scheduleVersion,slots:[...slots].map(([startAt,state])=>({startAt,state}))})}));
  }catch(e){status.textContent='Team availability not saved: '+errorText(e)+'. Refresh if the revision changed.';}
  finally{busy=false;paint();}
 };
 propose.onclick=async()=>{
  if(!data?.canSubmit||dirty||busy||!candidate.value)return;
  busy=true;paint();try{
   await api('/api/activity/matches/'+encodeURIComponent(matchId)+'/schedule-proposals',{method:'POST',body:JSON.stringify({proposerTeamKey:teamKey,proposedStartAt:Number(candidate.value),
     availability:{calendarRevision:data.calendarRevision,scheduleVersion:data.scheduleVersion,homeRevision:data.homeRevision,awayRevision:data.awayRevision}})});
   await onProposed();
  }catch(e){status.textContent='Proposal not created: '+errorText(e)+'. Refresh to see existing proposals or newer revisions.';}
  finally{busy=false;paint();}
 };
 paint();void load();
}
