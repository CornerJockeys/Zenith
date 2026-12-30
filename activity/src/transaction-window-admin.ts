import type {ActivityApi} from './admin';
type Season={seasonId:string;name:string;status:string};
type WindowState={revision:number;startsAt:number|null;endsAt:number|null;open:boolean};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const local=(n:number|null)=>{if(n===null)return '';const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(n*1000).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;};
export function mountTransactionWindowAdmin(host:HTMLElement,api:ActivityApi,seasons:Season[]){
 host.append(el('h3','Transactions opening window'),el('p','Control GM and AGM player signings and releases for each season. Franchise staff assignments remain with league administration. Times use Eastern Time. The end time is exclusive.'));
 if(!seasons.length){host.append(el('p','Create a season first.'));return;}
 const select=el('select'),start=el('input'),end=el('input'),status=el('p'),confirm=el('input');
 start.type=end.type='datetime-local';confirm.type='checkbox';status.setAttribute('role','status');
 for(const s of seasons){const o=el('option',s.name+' · '+s.status);o.value=s.seasonId;select.append(o);}
 select.value=seasons.find(s=>s.status==='active')?.seasonId??seasons.find(s=>s.status==='registration')?.seasonId??seasons[0].seasonId;
 const label=(t:string,n:HTMLElement)=>{const l=el('label',t+' ');l.append(n);return l;};
 const schedule=el('button','Save opening window'),lock=el('button','Lock immediately');
 for(const b of [schedule,lock]){b.type='button';b.className='action secondary';}
 const controls=el('div');controls.className='inline-form';controls.append(label('Season',select),label('Opens (ET)',start),label('Closes (ET)',end),label('Confirm change',confirm),schedule,lock);
 host.append(controls,status);
 let state:WindowState|null=null,seq=0,busy=false;
 const buttons=()=>{schedule.disabled=busy||!state||!confirm.checked||!start.value||!end.value;lock.disabled=busy||!state||!confirm.checked;};
 async function load(){
  const id=++seq;state=null;confirm.checked=false;busy=true;buttons();status.textContent='Loading window…';
  try{const r=await api<WindowState>('/api/activity/admin/seasons/'+encodeURIComponent(select.value)+'/transaction-window');if(id!==seq||!host.isConnected)return;
   state=r;start.value=local(r.startsAt);end.value=local(r.endsAt);status.textContent=r.startsAt===null?'Locked. No opening window is set.':(r.open?'Open now':'Currently closed')+' · '+local(r.startsAt).replace('T',' ')+' to '+local(r.endsAt).replace('T',' ')+' ET';
  }catch(e){if(id===seq)status.textContent='Could not load window. '+String(e);}
  finally{if(id===seq){busy=false;buttons();}}
 }
 async function save(action:'lock'|'schedule'){
  if(!state||busy||!confirm.checked)return;busy=true;buttons();
  try{await api('/api/activity/admin/seasons/'+encodeURIComponent(select.value)+'/transaction-window',{method:'POST',body:JSON.stringify({action,confirm:true,expectedRevision:state.revision,startLocal:start.value,endLocal:end.value})});await load();}
  catch(e){status.textContent='Could not save window. '+String(e)+' Reload by changing the season selection.';busy=false;state=null;buttons();}
 }
 select.onchange=()=>void load();confirm.onchange=start.oninput=end.oninput=buttons;
 schedule.onclick=()=>void save('schedule');lock.onclick=()=>void save('lock');void load();
}
