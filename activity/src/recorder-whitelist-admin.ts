import type {ActivityApi} from './admin';
import {requireSecondClick,runButtonAction,showActionMessage} from './ui-actions';

type MapRecord={mapId:string;mapUid:string|null;name:string;status:string};
type Config={schema:string;refreshSeconds:number;rooms:Array<{serverLogin:string;roomName:string}>;maps:Array<{mapUid:string;name:string}>};
const validLogin=(s:string)=>/^[A-Za-z0-9_-]{1,120}$/.test(s);
const validName=(s:string)=>s.length>0&&s.length<=120&&s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s);
function el<K extends keyof HTMLElementTagNameMap>(tag:K,css='',value=''):HTMLElementTagNameMap[K]{
 const node=document.createElement(tag);
 if(css)node.className=css;
 if(value)node.textContent=value;
 return node;
}
function button(text:string,css='mini-action'):HTMLButtonElement{
 const b=el('button',css,text);b.type='button';return b;
}
// Only changes centrally audited configuration. Never grants Nadeo room access.
export function mountRecorderWhitelistAdmin(host:HTMLElement,api:ActivityApi,catalog:MapRecord[]):void{
 let last=0;
 const endpoint='/api/activity/admin/recorder-whitelist';
 const activeMaps=catalog.filter(map=>map.status==='active'&&map.mapUid);
 async function refresh():Promise<void>{
  const id=++last;
  try{
   const config=await api<Config>(endpoint);
   if(!host.isConnected||id!==last)return;
   const heading=el('div','admin-section-heading');
   const title=el('div');
   title.append(el('h3','','Zenith Recorder approvals'),el('p','','Centrally approved rooms control automatic capture and presence reporting. Maps come from the active catalog. These approvals do not grant native room admission; Discord availability and Admin occupancy presentation are separate.'));
   heading.append(title);
   const rooms=el('div','admin-subsection');
   rooms.append(el('h4','','Approved rooms ('+config.rooms.length+'/128)'));
   const form=el('form','inline-form');
   const loginLabel=el('label','','Server login'),login=el('input');
   login.name='serverLogin';login.required=true;login.maxLength=120;login.spellcheck=false;login.placeholder='Exact server login';loginLabel.append(login);
   const nameLabel=el('label','','Display name'),name=el('input');
   name.name='roomName';name.required=true;name.maxLength=120;name.placeholder='Room name';nameLabel.append(name);
   const add=button('Approve room','action primary');add.type='submit';add.disabled=config.rooms.length>=128;
   form.append(loginLabel,nameLabel,add);
   form.addEventListener('submit',async event=>{
    event.preventDefault();
    const serverLogin=login.value.trim(),roomName=name.value.trim();
    if(!validLogin(serverLogin)||!validName(roomName)){
     showActionMessage(host,'Provide an exact server login and a valid 1–120 character room name.','error');return;
    }
    if(!requireSecondClick(add,'Click again to approve'))return;
    await runButtonAction(add,'Saving…',async()=>{
     await api(endpoint,{method:'PUT',body:JSON.stringify({kind:'room',serverLogin,roomName,enabled:true})});
     await refresh();showActionMessage(host,'Room approval saved.','success');
    },{scope:host});
   });
   rooms.append(form);
   const roomList=el('div','map-list');
   if(!config.rooms.length)roomList.append(el('p','','No approved rooms. Automatic recording and presence reporting remain denied.'));
   for(const room of config.rooms){
    const row=el('article','map-row'),description=el('div');
    description.append(el('strong','',room.roomName),el('span','',room.serverLogin));
    const remove=button('Revoke approval');
    remove.addEventListener('click',async()=>{
     if(!requireSecondClick(remove,'Click again to revoke'))return;
     await runButtonAction(remove,'Revoking…',async()=>{
      await api(endpoint,{method:'PUT',body:JSON.stringify({kind:'room',serverLogin:room.serverLogin,roomName:room.roomName,enabled:false})});
      await refresh();showActionMessage(host,'Room approval revoked.','success');
     },{scope:host});
    });
    row.append(description,remove);roomList.append(row);
   }
   rooms.append(roomList);
   const maps=el('div','admin-subsection');
   maps.append(el('h4','','Approved maps ('+config.maps.length+'/512)'),el('p','hint','Unapproved observed maps are preserved as discrepancy evidence, not admitted automatically.'));
   const enabled=new Set(config.maps.map(m=>m.mapUid)),mapList=el('div','map-list');
   if(!activeMaps.length)mapList.append(el('p','','No active maps. Add maps through the existing Maps editor.'));
   for(const map of activeMaps){
    const row=el('article','map-row'),description=el('div');
    description.append(el('strong','',map.name),el('span','',map.mapUid??''));
    const label=el('label','check-row','Approved'),check=el('input');
    check.type='checkbox';check.checked=enabled.has(map.mapUid??'');label.prepend(check);
    check.addEventListener('change',async()=>{
     const approved=check.checked;check.disabled=true;
     try{
      await api(endpoint,{method:'PUT',body:JSON.stringify({kind:'map',mapId:map.mapId,enabled:approved})});
      await refresh();showActionMessage(host,approved?'Map approved.':'Map approval revoked.','success');
     }catch(error){
      if(check.isConnected){check.checked=!approved;check.disabled=false;}
      showActionMessage(host,error instanceof Error?error.message:'Could not change map approval.','error');
     }
    });
    row.append(description,label);mapList.append(row);
   }
   maps.append(mapList);
   const actions=el('div','admin-actions'),reload=button('Refresh approvals','action secondary');
   reload.addEventListener('click',()=>void refresh());actions.append(reload);
   host.replaceChildren(heading,rooms,maps,actions);
  }catch(error){
   if(!host.isConnected||id!==last)return;
   const retry=button('Retry','action secondary');retry.addEventListener('click',()=>void refresh());
   host.replaceChildren(el('h3','','Zenith Recorder approvals'),el('p','','Unable to load approvals: '+(error instanceof Error?error.message:'Request failed')),retry);
  }
 }
 host.replaceChildren(el('h3','','Zenith Recorder approvals'),el('p','','Loading approvals…'));
 void refresh();
}
