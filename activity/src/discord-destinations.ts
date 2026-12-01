import type {ActivityApi} from './admin';
type Destination={key:string;label:string;revision:number;mode:string;channelId:string|null;channelName:string|null;validatedAt:number|null};
type View={schema:string;guildId:string;legacySchedulingChannelId:string|null;applied:false;destinations:Destination[]};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function mountDiscordDestinationDrafts(section:HTMLElement,api:ActivityApi){
 const message=el('p'),content=el('div'),reload=el('button','Load destination drafts');
 reload.type='button';reload.className='action secondary';message.setAttribute('role','status');
 section.replaceChildren(el('h3','Operational Discord channel drafts'),el('p','Prepare channel assignments for match notifications. Drafts do not change delivery or enable notices. The existing scheduling channel remains the live shared route.'),reload,message,content);
 const path='/api/activity/admin/discord-destination-drafts';let seq=0;
 const load=async()=>{
  const id=++seq;reload.disabled=true;content.replaceChildren();message.textContent='Loading…';
  try{
   const v=await api<View>(path);if(id!==seq||!section.isConnected)return;
   if(v.schema!=='zenith.discord-destination-drafts.v1'||v.applied!==false||!Array.isArray(v.destinations)||v.destinations.length!==5)throw Error();
   message.textContent='Legacy shared scheduling channel: '+(v.legacySchedulingChannelId??'Not configured');
   for(const d of v.destinations){
    const form=el('form');form.className='schedule-form';
    const mode=el('select'),input=el('input'),confirm=el('input'),save=el('button','Save draft'),status=el('p');
    for(const [value,text] of [['inherit','Inherit scheduling'],['disabled','Disable destination'],['assigned','Assign channel']]){const option=el('option',text);option.value=value;mode.append(option);}mode.value=d.mode;
    input.type='text';input.inputMode='numeric';input.maxLength=25;input.pattern='[1-9][0-9]{9,24}';input.value=d.channelId??'';confirm.type='checkbox';confirm.required=true;
    const update=()=>{input.disabled=mode.value!=='assigned';input.required=!input.disabled;confirm.checked=false;};mode.onchange=update;update();
    save.type='submit';save.className='action secondary';
    const labelMode=el('label','Draft behavior '),labelInput=el('label','Channel ID '),labelConfirm=el('label','Confirm staged change (not live) ');labelMode.append(mode);labelInput.append(input);labelConfirm.append(confirm);
    form.append(el('strong',d.label),el('p','Draft revision '+d.revision+(d.channelName?' · #'+d.channelName:'')),labelMode,labelInput,labelConfirm,save,status);content.append(form);
    form.onsubmit=async e=>{e.preventDefault();if(!form.checkValidity()||!confirm.checked)return;save.disabled=true;status.textContent='Validating…';
     try{const result=await api<{applied:false;destination:Destination}>(path,{method:'PUT',body:JSON.stringify({key:d.key,mode:mode.value,channelId:mode.value==='assigned'?input.value:null,confirm:true,expectedRevision:d.revision})});if(result.applied!==false)throw Error();if(id===seq&&section.isConnected){await load();message.textContent='Draft saved. No delivery changed.';}}
     catch(err){if(id===seq&&section.isConnected)status.textContent='Draft not saved: '+(err instanceof Error?err.message:'Unavailable')+'. Refresh for concurrent changes.';}
     finally{save.disabled=false;confirm.checked=false;}
    };
   }
  }catch{if(id===seq&&section.isConnected)message.textContent='Destination drafts unavailable. Existing routing unchanged.';}
  finally{if(id===seq&&section.isConnected){reload.disabled=false;reload.textContent='Refresh destination drafts';}}
 };
 reload.onclick=()=>void load();
}
