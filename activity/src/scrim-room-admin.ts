import type {ActivityApi} from './admin';

type RoomMap={uid:string;name:string};
type Room={serverLogin:string;roomName:string;enabled:boolean;maps:RoomMap[]|null;scrimId:string|null};
type Response={rooms:Room[]};
const path='/api/activity/admin/scrims/room-pool';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const label=(text:string,control:HTMLElement)=>{const n=el('label',text+' ');n.append(control);return n;};
const button=(text:string)=>{const n=el('button',text);n.type='button';n.className='action secondary';return n;};
const input=(max:number)=>{const n=el('input');n.maxLength=max;return n;};

export function mountScrimRoomAdmin(section:HTMLElement,api:ActivityApi){
 const load=button('Load rooms'),save=button('Save room'),add=button('New room'),select=el('select'),
  login=input(120),name=input(120),enabled=el('input'),tracked=el('input'),status=el('p'),summary=el('p'),overview=el('ul'),form=el('div');
 enabled.type='checkbox';tracked.type='checkbox';status.setAttribute('role','status');
 const maps=Array.from({length:3},(_,i)=>{
  const uid=input(120),name=input(160),row=el('div');row.className='config-row';
  row.append(el('h4','Map '+(i+1)),label('Trackmania UID',uid),label('Map name',name));
  return {uid,name,row};
 });
 let rooms:Room[]=[],loaded=false,busy=false,selected:string|null=null;
 const refresh=()=>{
  load.disabled=busy;add.disabled=busy||!loaded;select.disabled=busy||!loaded;
  form.hidden=!loaded;save.disabled=busy||!loaded;
  login.disabled=busy;login.readOnly=selected!==null;name.disabled=busy;enabled.disabled=busy;tracked.disabled=busy;
  for(const m of maps){m.row.hidden=!tracked.checked;m.uid.disabled=busy||!tracked.checked;m.name.disabled=busy||!tracked.checked;}
 };
 const show=(room:Room|null)=>{
  selected=room?.serverLogin??null;login.value=room?.serverLogin??'';name.value=room?.roomName??'';
  enabled.checked=room?.enabled??true;tracked.checked=!!room?.maps;
  maps.forEach((m,i)=>{m.uid.value=room?.maps?.[i]?.uid??'';m.name.value=room?.maps?.[i]?.name??'';});
  select.value=selected??'';refresh();
 };
 const render=(data:Response,selection:string|null)=>{
  if(!Array.isArray(data?.rooms))throw Error('Unexpected room response.');
  rooms=data.rooms;loaded=true;select.replaceChildren();
  const blank=el('option','New room');blank.value='';select.append(blank);
  for(const r of rooms){const o=el('option',r.roomName+' · '+r.serverLogin+(r.enabled?'':' · disabled')+(r.scrimId?' · in use':''));o.value=r.serverLogin;select.append(o);}
  summary.textContent=rooms.length+' rooms · '+rooms.filter(r=>r.maps).length+' with recorded maps';
  overview.replaceChildren(...rooms.map(r=>el('li',r.roomName+' · '+r.serverLogin+' — '+
   (r.maps?r.maps.map(m=>m.name).join(' → '):'Maps not recorded'))));
  show(rooms.find(r=>r.serverLogin===selection)??null);
 };
 const run=async(fn:()=>Promise<void>)=>{
  if(busy)return;busy=true;refresh();status.textContent='Working…';
  try{await fn();}catch(e){status.textContent=e instanceof Error?e.message:'Room settings unavailable.';}
  finally{busy=false;refresh();}
 };
 load.onclick=()=>void run(async()=>{render(await api<Response>(path),selected);status.textContent='Rooms loaded.';});
 add.onclick=()=>{show(null);status.textContent='Enter the existing Trackmania room details.';};
 select.onchange=()=>{show(rooms.find(r=>r.serverLogin===select.value)??null);status.textContent='';};
 tracked.onchange=refresh;
 save.onclick=()=>void run(async()=>{
  const serverLogin=login.value.trim(),roomName=name.value.trim();
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(serverLogin)||!roomName)throw Error('Enter a valid server login and room name.');
  if(selected===null&&rooms.some(r=>r.serverLogin===serverLogin))throw Error('Select the existing room to edit it.');
  const rotation=maps.map(m=>({uid:m.uid.value.trim(),name:m.name.value.trim()}));
  if(tracked.checked&&(rotation.some(m=>!m.uid||!m.name)||new Set(rotation.map(m=>m.uid)).size!==3))
   throw Error('Enter three distinct map UIDs and names.');
  const body={serverLogin,roomName,enabled:enabled.checked,maps:tracked.checked?rotation:null};
  render(await api<Response>(path,{method:'POST',body:JSON.stringify(body)}),serverLogin);
  status.textContent='Room saved.';
 });
 form.append(label('Room name',name),label('Server login',login),label('Available for assignment',enabled),
  label('Track this room’s three maps',tracked),...maps.map(m=>m.row),save);
 section.replaceChildren(el('h3','Scrim rooms'),el('p','Track existing rooms and their optional map rotations. Changes do not modify Trackmania rooms.'),
  load,summary,overview,label('Room',select),add,form,status);
 refresh();
}
