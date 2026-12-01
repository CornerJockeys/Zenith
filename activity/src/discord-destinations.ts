import type {ActivityApi} from './admin';
type Active={revision:number|null;mode:string;channelId:string|null;channelName:string|null;effectiveState:string;effectiveChannelId:string|null;effectiveReason:string|null;configScope:string;routeScope:string|null};
type Destination={active:Active;key:string;label:string;revision:number;mode:string;channelId:string|null;channelName:string|null;validatedAt:number|null};
type View={schema:string;guildId:string;legacySchedulingChannelId:string|null;applied:false;destinations:Destination[]};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function mountDiscordDestinationDrafts(section:HTMLElement,api:ActivityApi){
 const message=el('p'),content=el('div'),reload=el('button','Load destination drafts');
 reload.type='button';reload.className='action secondary';message.setAttribute('role','status');
 section.replaceChildren(el('h3','Operational Discord channels'),el('p','Save a draft, then explicitly activate it. Activation changes routing only; it does not enable disabled features or send a message. Test sends use the current active destination.'),reload,message,content);
 const path='/api/activity/admin/discord-destination-drafts';let seq=0;
 const load=async()=>{
  const id=++seq;reload.disabled=true;content.replaceChildren();message.textContent='Loading…';
  try{
   const v=await api<View>(path);if(id!==seq||!section.isConnected)return;
   if(v.schema!=='zenith.discord-destination-drafts.v1'||v.applied!==false||!Array.isArray(v.destinations)||v.destinations.length!==5)throw Error();
   message.textContent='Legacy shared scheduling channel: '+(v.legacySchedulingChannelId??'Not configured');
   for(const d of v.destinations){
    if(!d.active||typeof d.active.configScope!=='string')throw Error();
    const form=el('form');form.className='schedule-form';
    const mode=el('select'),input=el('input'),confirm=el('input'),save=el('button','Save draft'),status=el('p');
    for(const [value,text] of [['inherit','Inherit scheduling'],['disabled','Disable destination'],['assigned','Assign channel']]){const option=el('option',text);option.value=value;mode.append(option);}mode.value=d.mode;
    input.type='text';input.inputMode='numeric';input.maxLength=25;input.pattern='[1-9][0-9]{9,24}';input.value=d.channelId??'';confirm.type='checkbox';confirm.required=true;
    const update=()=>{input.disabled=mode.value!=='assigned';input.required=!input.disabled;confirm.checked=false;};mode.onchange=update;update();
    save.type='submit';save.className='action secondary';
    const labelMode=el('label','Draft behavior '),labelInput=el('label','Channel ID '),labelConfirm=el('label','Confirm staged change (not live) ');labelMode.append(mode);labelInput.append(input);labelConfirm.append(confirm);
    form.append(el('strong',d.label),el('p','Draft revision '+d.revision+(d.channelName?' · #'+d.channelName:'')),el('p','Active revision '+(d.active.revision??'Invalid')+' · '+d.active.mode+' · '+(d.active.effectiveChannelId??d.active.effectiveReason??d.active.effectiveState)),labelMode,labelInput,labelConfirm,save,status);content.append(form);
    const activate=el('button','Activate saved draft'),test=el('button','Send test to active channel'),approve=el('input'),approveLabel=el('label','Confirm activation of saved revision '+d.revision+' '),testApprove=el('input'),testLabel=el('label','Confirm one neutral test message to '+(d.active.effectiveChannelId??'no channel')+' ');
    approve.type='checkbox';testApprove.type='checkbox';approveLabel.append(approve);testLabel.append(testApprove);activate.type=test.type='button';activate.className=test.className='action secondary';
    const canActivate=d.active.revision!==null&&d.revision>d.active.revision,canTest=d.active.effectiveState==='candidate'&&!!d.active.routeScope;
    approve.disabled=!canActivate;testApprove.disabled=!canTest;activate.disabled=true;test.disabled=true;
    approve.onchange=()=>{activate.disabled=!canActivate||!approve.checked;};testApprove.onchange=()=>{test.disabled=!canTest||!testApprove.checked;};
    form.append(approveLabel,activate,testLabel,test);
    activate.onclick=async()=>{if(!approve.checked||!canActivate)return;activate.disabled=true;save.disabled=true;test.disabled=true;approve.checked=false;status.textContent='Activating saved revision…';try{const r=await api<{activatedRevision:number}>('/api/activity/admin/discord-destination-activate',{method:'POST',body:JSON.stringify({key:d.key,confirm:true,expectedDraftRevision:d.revision,expectedActiveRevision:d.active.revision,expectedConfigScope:d.active.configScope})});if(r.activatedRevision!==d.revision)throw Error();if(id===seq&&section.isConnected){await load();message.textContent='Routing activated. No test message sent.';}}catch{if(id===seq&&section.isConnected){status.textContent='Activation not confirmed. Refresh before retrying.';save.disabled=false;}}};
    test.onclick=async()=>{if(!testApprove.checked||!canTest)return;test.disabled=true;save.disabled=true;activate.disabled=true;testApprove.checked=false;status.textContent='Sending one neutral test…';try{const r=await api<{state:string;channelId:string}>('/api/activity/admin/discord-destination-test',{method:'POST',body:JSON.stringify({key:d.key,confirm:true,expectedConfigScope:d.active.configScope,expectedRouteScope:d.active.routeScope})});if(id===seq&&section.isConnected)status.textContent=r.state==='sent'?'Test confirmed in '+r.channelId:'Test not confirmed ('+r.state+'). Check the channel before another attempt.';}catch{if(id===seq&&section.isConnected)status.textContent='Test not confirmed or rate limited. Check the channel before retrying.';}finally{save.disabled=false;}};
    form.onsubmit=async e=>{e.preventDefault();if(!form.checkValidity()||!confirm.checked)return;save.disabled=true;activate.disabled=true;test.disabled=true;approve.checked=false;testApprove.checked=false;status.textContent='Validating…';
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
