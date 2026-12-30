import type {ActivityApi} from './admin';
type Player={tmidNumber:number;name:string;slotKey?:string|null};
type Group={division:string;slots:{slotKey:string;membershipId:string|null}[];players:Player[];cap:{status:string;main:{total:number|null;cap:number;remaining:number|null}|null;issues:string[]};capEnforced:boolean};
type Data={window:{revision:number;open:boolean;startsAt:number|null;endsAt:number|null};ready:boolean;policyRevision:number|null;rosterRevision:number|null;generation:number;groups:Group[];candidates:Player[];history:{action:string;tmidNumber:number;division:string;effectiveAt:number;reason:string}[]};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const date=(n:number|null)=>n===null?'Unset':new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'}).format(n*1000)+' ET';
export function mountTransactionsPanel(host:HTMLElement,api:ActivityApi,seasonId:string,franchiseKey:string){
 const base='/api/activity/transactions?'+new URLSearchParams({seasonId,franchiseKey});
 let seq=0,data:Data|null=null,division='',search='',busy=false;
 async function load(){
  const id=++seq;host.replaceChildren(el('h3','Transactions center'),el('p','Loading…'));
  try{const d=await api<Data>(base+'&search='+encodeURIComponent(search));if(id!==seq||!host.isConnected)return;data=d;if(!d.groups.some(g=>g.division===division))division=d.groups[0]?.division??'';paint();}
  catch(e){if(id!==seq||!host.isConnected)return;host.replaceChildren(el('h3','Transactions center'),el('p','Could not load transactions. '+String(e)));const retry=el('button','Retry');retry.onclick=()=>void load();host.append(retry);}
 }
 function paint(){
  if(!data)return;const d=data,group=d.groups.find(g=>g.division===division);
  host.replaceChildren(el('h3','Transactions center'),el('p',d.window.open?'Player transactions are open.':'Player transactions are locked.'));
  if(d.window.startsAt!==null)host.append(el('p','Opening window · '+date(d.window.startsAt)+' – '+date(d.window.endsAt)));
  if(!d.ready)host.append(el('p','The season roster and competition policy must be confirmed before making transactions.'));
  if(!group)return;
  const div=el('select');for(const g of d.groups){const o=el('option',g.division);o.value=g.division;div.append(o);}div.value=division;div.onchange=()=>{division=div.value;paint();};
  const label=(s:string,n:HTMLElement)=>{const l=el('label',s+' ');l.append(n);return l;};
  host.append(label('Division',div));
  const cap=group.cap;
  host.append(el('p',!group.capEnforced?'Salary cap enforcement is not configured for this division. Signings are unavailable.':cap.main&&cap.main.total!==null?'Salary cap · '+cap.main.total+' / '+cap.main.cap+' · '+cap.main.remaining+' remaining · '+cap.status.replaceAll('_',' '):'Salary cap unavailable. A confirmed salary snapshot for the current calendar week is required for signings.'));
  const searchForm=el('form'),query=el('input'),find=el('button','Search free agents');query.value=search;query.maxLength=80;query.placeholder='Name or TM ID';find.type='submit';searchForm.className='inline-form';searchForm.append(label('Search',query),find);
  searchForm.onsubmit=e=>{e.preventDefault();search=query.value.trim();void load();};host.append(searchForm);
  const actionForm=el('form'),action=el('select'),slot=el('select'),player=el('select'),reason=el('input'),confirm=el('input'),submit=el('button','Submit transaction'),message=el('p');
  actionForm.className='inline-form';reason.required=true;reason.maxLength=500;confirm.type='checkbox';confirm.required=true;submit.type='submit';message.setAttribute('role','status');
  for(const [v,t] of [['sign','Sign free agent'],['release','Release player']]){const o=el('option',t);o.value=v;action.append(o);}
  const fill=()=>{
   slot.replaceChildren();player.replaceChildren();confirm.checked=false;
   const signing=action.value==='sign';
   const slots=group.slots.filter(s=>signing?s.membershipId===null:s.membershipId!==null);
   for(const s of slots){const o=el('option',s.slotKey);o.value=s.slotKey;slot.append(o);}
   const people=signing?d.candidates:group.players.filter(p=>p.slotKey===slot.value);
   for(const p of people){const o=el('option',p.name+' · TM'+p.tmidNumber);o.value=String(p.tmidNumber);player.append(o);}
   submit.disabled=busy||!d.ready||!d.window.open||!slot.value||!player.value||(signing&&(!group.capEnforced||cap.status==='unknown'));
  };
  action.onchange=fill;slot.onchange=()=>{if(action.value==='release'){const selected=slot.value;player.replaceChildren();for(const p of group.players.filter(p=>p.slotKey===selected)){const o=el('option',p.name+' · TM'+p.tmidNumber);o.value=String(p.tmidNumber);player.append(o);}submit.disabled=busy||!d.ready||!d.window.open||!player.value;confirm.checked=false;}};
  player.onchange=()=>{confirm.checked=false;};
  actionForm.append(label('Action',action),label('Roster slot',slot),label('Player',player),label('Reason',reason),label('Confirm transaction',confirm),submit);
  host.append(actionForm,message);fill();
  let pendingId='';
  actionForm.onsubmit=async e=>{
   e.preventDefault();if(busy||submit.disabled||!confirm.checked||!d.policyRevision||!d.rosterRevision)return;
   busy=true;submit.disabled=true;pendingId ||=crypto.randomUUID();message.textContent='Submitting…';
   try{await api(base,{method:'POST',body:JSON.stringify({requestId:pendingId,action:action.value,division,slotKey:slot.value,tmidNumber:Number(player.value),reason:reason.value,confirm:true,expectedPolicyRevision:d.policyRevision,expectedRosterRevision:d.rosterRevision,expectedWindowRevision:d.window.revision,expectedGeneration:d.generation})});pendingId='';await load();}
   catch(err){message.textContent='Transaction could not be confirmed. '+String(err)+' Refresh before changing the request.';const refresh=el('button','Refresh transactions');refresh.type='button';refresh.onclick=()=>void load();message.append(refresh);}
   finally{busy=false;submit.disabled=false;}
  };
  host.append(el('h4','Recent transactions'));
  if(!d.history.length)host.append(el('p','No transactions recorded.'));
  for(const h of d.history)host.append(el('p',h.action+' · TM'+h.tmidNumber+' · '+h.division+' · '+date(h.effectiveAt)+' · '+h.reason));
 }
 void load();
}
