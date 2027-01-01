import type {ActivityApi} from './admin';
import {localGridPosition,mountAvailabilityGrid,type AvailabilityCell} from './availability-grid';
type Slot={slot:number;state:1|2};
type Report={revision:number;slots:Slot[]};
type Team={roster:number;submitted:number;counts:{available:number;preferred:number}[]};
const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const button=(text:string)=>{const b=el('button',text);b.type='button';b.className='mini-action';return b;};
// Stored slots are half-hours in a UTC week. Display the current reference
// week in the viewer's timezone without changing the stored slot identifiers.
function referenceWeek(){
 const now=new Date();
 return Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-((now.getUTCDay()+6)%7)*86400000;
}
function practiceCells(start:number):AvailabilityCell[]{
 const format=new Intl.DateTimeFormat(undefined,{weekday:'long',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
 return Array.from({length:336},(_,slot)=>{
  const d=new Date(start+slot*1800000);
  return {key:slot,...localGridPosition(d),label:format.format(d)};
 });
}
export function mountPracticeAvailability(host:HTMLElement,api:ActivityApi){
 const gridHost=el('div'),status=el('p'),save=button('Save practice availability');
 status.setAttribute('role','status');
 host.replaceChildren(el('h3','My practice availability'),el('p','Recurring weekly times in '+Intl.DateTimeFormat().resolvedOptions().timeZone+'. The grid uses this week as its local-time reference. Stored UTC times remain fixed through daylight saving changes.'),gridHost,status,save);
 let revision=0,slots=new Map<number,1|2>(),loaded=false,busy=false,dirty=false;
 const cells=practiceCells(referenceWeek());
 const grid=mountAvailabilityGrid(gridHost,{columns:days,editable:true,onChange:(key,state)=>{
  if(!loaded||busy)return;
  if(state===0)slots.delete(key);else slots.set(key,state);
  dirty=true;save.disabled=false;status.textContent='Unsaved changes.';
 }});
 const paint=()=>{
  grid.render(cells.map(c=>({...c,state:slots.get(c.key)??0})));
  grid.setDisabled(busy||!loaded);save.disabled=busy||!loaded||!dirty;
 };
 save.onclick=async()=>{
  if(busy||!loaded||!dirty)return;busy=true;grid.setDisabled(true);save.disabled=true;status.textContent='Saving…';
  try{
   const data=await api<Report>('/api/activity/practice-availability/mine',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:revision,slots:[...slots].map(([slot,state])=>({slot,state}))})});
   revision=data.revision;dirty=false;status.textContent='Practice availability saved.';
  }catch{status.textContent='Could not save. Reopen this panel to reload if the report changed.';}
  finally{busy=false;grid.setDisabled(false);save.disabled=!dirty;}
 };
 busy=true;paint();status.textContent='Loading practice availability…';
 void api<Report>('/api/activity/practice-availability/mine').then(data=>{
  revision=data.revision;slots=new Map(data.slots.map(s=>[s.slot,s.state]));loaded=true;status.textContent='Availability loaded.';
 }).catch(()=>{status.textContent='Practice availability could not be loaded.';}).finally(()=>{busy=false;paint();});
}
export function mountTeamPracticeAvailability(host:HTMLElement,api:ActivityApi,teams:string[]){
 if(!teams.length){host.replaceChildren(el('p','No authorized teams.'));return;}
 const team=el('select'),result=el('div'),status=el('p'),refresh=button('Refresh team availability');
 for(const key of teams){const o=el('option',key);o.value=key;team.append(o);}
 const label=el('label','Team ');label.append(team);status.setAttribute('role','status');
 host.replaceChildren(el('h3','Team practice availability'),el('p','Times shown in your local time zone ('+Intl.DateTimeFormat().resolvedOptions().timeZone+'). Each cell shows the number of players available. Brighter cells have more available players.'),label,refresh,status,result);
 const cells=practiceCells(referenceWeek()),grid=mountAvailabilityGrid(result,{columns:days});
 let seq=0;
 const load=async()=>{
  const id=++seq;result.hidden=true;status.textContent='Loading team availability…';
  try{
   const data=await api<Team>('/api/activity/practice-availability/team?'+new URLSearchParams({franchiseKey:team.value}));
   if(id!==seq)return;
   grid.render(cells.map(c=>{const n=data.counts[c.key];return {...c,count:n.available+'/'+data.roster,detail:n.preferred+' preferred',intensity:data.roster?n.available/data.roster:0};}));
   result.hidden=false;status.textContent=data.submitted+'/'+data.roster+' players submitted availability.';
  }catch{if(id===seq)status.textContent='Team availability is unavailable.';}
 };
 team.onchange=refresh.onclick=()=>void load();void load();
}
