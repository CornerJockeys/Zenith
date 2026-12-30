import type {ActivityApi} from './admin';
type Slot={slot:number;state:1|2};
type Report={revision:number;slots:Slot[]};
type Team={roster:number;submitted:number;counts:{available:number;preferred:number}[]};
const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const button=(text:string)=>{const b=el('button',text);b.type='button';b.className='mini-action';return b;};
const label=(text:string,node:HTMLElement)=>{const l=el('label',text+' ');l.append(node);return l;};
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const utcDayLabel=(slot:number)=>{
 // Display the current UTC week in the viewer's timezone.
 const now=new Date();
 const monday=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-((now.getUTCDay()+6)%7)*86400000;
 const date=new Date(monday+slot*1800000);
 return new Intl.DateTimeFormat(undefined,{timeZone:zone,weekday:'short',hour:'numeric',minute:'2-digit'}).format(date);
};
export function mountPracticeAvailability(host:HTMLElement,api:ActivityApi,teams:string[]){
 const day=el('select'),grid=el('div'),status=el('p'),save=button('Save practice availability');
 const clear=button('Clear day'),all=button('Mark day available');
 grid.className='availability-grid';status.setAttribute('role','status');
 days.forEach((name,i)=>{const o=el('option',name);o.value=String(i);day.append(o);});
 host.replaceChildren(el('h3','Practice availability'),el('p','Recurring weekly availability for practice and tryouts. No match week is required. Days use UTC; times are displayed in '+zone+' for the current week. UTC slots stay fixed through daylight saving changes.'),label('UTC day',day),status,grid,all,clear,save);
 let revision=0,slots=new Map<number,1|2>(),loaded=false,busy=false,dirty=false;
 const paint=()=>{
  grid.replaceChildren();
  for(let slot=Number(day.value)*48;slot<(Number(day.value)+1)*48;slot++){
   const state=slots.get(slot)??0;
   const b=button(utcDayLabel(slot)+' · '+['Unavailable','Available','Preferred'][state]);
   b.dataset.availabilityState=String(state);b.disabled=busy||!loaded;
   b.setAttribute('aria-pressed',String(state!==0));
   b.onclick=()=>{if(state===0)slots.set(slot,1);else if(state===1)slots.set(slot,2);else slots.delete(slot);dirty=true;paint();};grid.append(b);
  }
  save.disabled=busy||!loaded||!dirty;all.disabled=clear.disabled=busy||!loaded;day.disabled=busy||!loaded;
 };
 day.onchange=paint;
 all.onclick=()=>{for(let i=Number(day.value)*48;i<(Number(day.value)+1)*48;i++)slots.set(i,1);dirty=true;paint();};
 clear.onclick=()=>{for(let i=Number(day.value)*48;i<(Number(day.value)+1)*48;i++)slots.delete(i);dirty=true;paint();};
 save.onclick=async()=>{
  if(busy||!loaded)return;busy=true;paint();status.textContent='Saving…';
  try{
   const data=await api<Report>('/api/activity/practice-availability/mine',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:revision,slots:[...slots].map(([slot,state])=>({slot,state}))})});
   revision=data.revision;dirty=false;status.textContent='Practice availability saved.';
  }catch(e){status.textContent='Could not save. Reopen this panel to reload if the report changed.';}
  finally{busy=false;paint();}
 };
 busy=true;paint();status.textContent='Loading practice availability…';
 void api<Report>('/api/activity/practice-availability/mine').then(data=>{
  revision=data.revision;slots=new Map(data.slots.map(s=>[s.slot,s.state]));loaded=true;status.textContent='Select a time to cycle unavailable, available and preferred.';
 }).catch(()=>{status.textContent='Practice availability could not be loaded.';}).finally(()=>{busy=false;paint();});
 if(teams.length){const teamHost=el('section');host.append(teamHost);mountTeamPracticeAvailability(teamHost,api,teams);}
}
export function mountTeamPracticeAvailability(host:HTMLElement,api:ActivityApi,teams:string[]){
 if(!teams.length){host.replaceChildren(el('p','No authorized teams.'));return;}

  const team=el('select'),result=el('div'),teamDay=el('select'),refresh=button('Refresh team availability');
  for(const key of teams){const o=el('option',key);o.value=key;team.append(o);}
  days.forEach((name,i)=>{const o=el('option',name);o.value=String(i);teamDay.append(o);});
  host.replaceChildren(el('h3','Team practice availability'),el('p','Recurring player availability. No match week is required. Times shown in '+zone+'.'),label('Team',team),label('UTC day',teamDay),refresh,result);
  let seq=0;
  const load=async()=>{
   const id=++seq;result.replaceChildren(el('p','Loading team availability…'));
   try{
    const data=await api<Team>('/api/activity/practice-availability/team?'+new URLSearchParams({franchiseKey:team.value}));
    if(id!==seq)return;
    const cells=el('div');cells.className='availability-grid';
    for(let i=Number(teamDay.value)*48;i<(Number(teamDay.value)+1)*48;i++){
     const c=data.counts[i],tile=el('div',utcDayLabel(i)+' · '+c.available+'/'+data.roster+' available ('+c.preferred+' preferred)');
     tile.className='availability-cell';tile.style.backgroundColor='rgba(44,171,117,'+(data.roster?c.available/data.roster*.55:0)+')';cells.append(tile);
    }
    result.replaceChildren(el('p',data.submitted+'/'+data.roster+' players submitted availability.'),cells);
   }catch{if(id===seq)result.replaceChildren(el('p','Team availability is unavailable.'));}
  };
  team.onchange=teamDay.onchange=refresh.onclick=()=>void load();void load();

}
