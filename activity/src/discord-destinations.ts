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
 const services=el('div');section.append(services);mountServiceDestinationDrafts(services,api);
 const review=el('div');section.append(review);mountDeliveryReview(review,api);
}

type ServiceProof={proofId:string;revision:number;state:string;expiresAt:number;completedAt:number|null};
type ServiceAction={actionId:string;kind:string;state:string;channelId:string;messageId:string|null;requestedAt:number};
type ServiceDestination={actions?:ServiceAction[];proof?:ServiceProof|null;active:{revision:number|null;source:string;state:string;channelId:string|null;mode:string|null;scope:string|null};key:string;label:string;group:string;guildId:string;legacyChannelId:string|null;consumers:string[];requirements:string;disabledEffect:string;revision:number;mode:string;channelId:string|null;activeChannelId:string|null;activeSource:string;validationState:string;draftScopeCurrent:boolean};
function mountServiceDestinationDrafts(section:HTMLElement,api:ActivityApi){
 const path='/api/activity/admin/discord-service-destination-drafts',reload=el('button','Load registration and ticket destinations'),message=el('p'),content=el('div');
 reload.type='button';reload.className='action secondary';message.setAttribute('role','status');
 section.replaceChildren(el('h3','Registration & ticket channel configuration'),el('p','Prepare assignments for existing service channels. These drafts do not change routing. Request a short-lived OPS validation of a saved draft when commissioning is configured. Activate a verified draft only after commissioning has enabled activation.'),reload,message,content);
 let seq=0;
 const load=async()=>{
  const id=++seq;reload.disabled=true;content.replaceChildren();message.textContent='Loading…';
  try{
   const v=await api<{schema:string;applied:false;proofConfigured?:boolean;activationConfigured?:boolean;actionsConfigured?:boolean;destinations:ServiceDestination[]}>(path);
   if(id!==seq||!section.isConnected)return;
   if(v.schema!=='zenith.discord-service-destination-drafts.v1'||v.applied!==false||!Array.isArray(v.destinations))throw Error();
   message.textContent=v.activationConfigured?'Service activation enabled. Changes require a fresh proof and explicit confirmation.':'Activation locked pending commissioning.';
   let group='';
   for(const d of v.destinations){
    if(group!==d.group){group=d.group;content.append(el('h4',group));}
    const form=el('form'),mode=el('select'),input=el('input'),confirm=el('input'),save=el('button','Save unvalidated draft'),status=el('p');
    form.className='schedule-form';status.setAttribute('role','status');
    for(const [value,label] of [['legacy','Retain existing route'],['disabled','Disable when activated'],['assigned','Assign channel']]){const option=el('option',label);option.value=value;mode.append(option);}
    mode.value=d.mode;input.type='text';input.inputMode='numeric';input.maxLength=25;input.pattern='[1-9][0-9]{9,24}';input.value=d.channelId??'';confirm.type='checkbox';confirm.required=true;
    const update=()=>{input.disabled=mode.value!=='assigned';input.required=!input.disabled;confirm.checked=false;};mode.onchange=update;update();
    save.type='submit';save.className='action secondary';
    const labelMode=el('label','Draft behavior '),labelInput=el('label','Proposed channel ID '),labelConfirm=el('label','Confirm draft only (no routing change) ');
    labelMode.append(mode);labelInput.append(input);labelConfirm.append(confirm);
    form.append(el('strong',d.label),el('p','Configured guild: '+d.guildId+' · Consumers: '+d.consumers.join(', ')),el('p','Active revision '+(d.active.revision??'Invalid')+' · '+d.active.source+' · '+(d.active.channelId??d.active.state)),el('p','Draft revision '+d.revision+' · '+(d.draftScopeCurrent?'Saved intent':'Legacy scope changed — refresh draft')),el('p',d.requirements),el('p','Disabled behavior: '+d.disabledEffect),labelMode,labelInput,labelConfirm,save,status);
    const proofButton=el('button','Request OPS validation'),proofConfirm=el('input'),proofLabel=el('label','Confirm read-only validation of saved revision '+d.revision+' ');
    proofButton.type='button';proofButton.className='action secondary';proofConfirm.type='checkbox';proofLabel.append(proofConfirm);const canProof=!!v.proofConfigured&&d.revision>0&&d.draftScopeCurrent;proofConfirm.disabled=!canProof;proofButton.disabled=true;proofConfirm.onchange=()=>{proofButton.disabled=!canProof||!proofConfirm.checked;};
    form.append(el('p','OPS proof: '+(d.proof?d.proof.state+' · revision '+d.proof.revision:'Not requested')+(!v.proofConfigured?' · commissioning not configured':'')),proofLabel,proofButton);
    proofButton.onclick=async()=>{if(!canProof||!proofConfirm.checked)return;proofButton.disabled=true;save.disabled=true;proofConfirm.checked=false;status.textContent='Requesting read-only proof…';try{await api<ServiceProof>('/api/activity/admin/discord-service-destination-proof',{method:'POST',body:JSON.stringify({key:d.key,expectedRevision:d.revision,confirm:true})});if(id===seq&&section.isConnected){await load();message.textContent='Proof requested. Refresh to check the result. No routing changed.';}}catch{if(id===seq&&section.isConnected)status.textContent='Proof request not confirmed. Refresh before retrying.';}finally{save.disabled=false;}};
    const activate=el('button','Activate verified draft'),activateConfirm=el('input'),activateLabel=el('label','Confirm routing change to saved revision '+d.revision+' ');
    activate.type='button';activate.className='action secondary';activateConfirm.type='checkbox';activateLabel.append(activateConfirm);
    const canActivate=!!v.activationConfigured&&d.active.revision!==null&&d.revision>d.active.revision&&d.draftScopeCurrent&&d.proof?.state==='verified';activateConfirm.disabled=!canActivate;activate.disabled=true;activateConfirm.onchange=()=>{activate.disabled=!canActivate||!activateConfirm.checked;};form.append(activateLabel,activate);
    activate.onclick=async()=>{if(!canActivate||!activateConfirm.checked||!d.proof)return;activate.disabled=true;activateConfirm.checked=false;save.disabled=true;proofButton.disabled=true;status.textContent='Validating and activating…';try{const r=await api<{activatedRevision:number}>('/api/activity/admin/discord-service-destination-activate',{method:'POST',body:JSON.stringify({key:d.key,expectedActiveRevision:d.active.revision,expectedDraftRevision:d.revision,proofId:d.proof.proofId,confirm:true})});if(r.activatedRevision!==d.revision)throw Error();if(id===seq&&section.isConnected){await load();message.textContent='Routing activated. No test or panel was published.';}}catch{if(id===seq&&section.isConnected)status.textContent='Activation not confirmed. Refresh and request a fresh proof if needed.';}finally{save.disabled=false;}};
    form.onsubmit=async e=>{e.preventDefault();if(!form.checkValidity()||!confirm.checked)return;save.disabled=true;proofButton.disabled=true;proofConfirm.checked=false;activate.disabled=true;activateConfirm.checked=false;status.textContent='Saving draft…';
     try{const result=await api<{applied:false}>(path,{method:'PUT',body:JSON.stringify({key:d.key,mode:mode.value,channelId:mode.value==='assigned'?input.value:null,confirm:true,expectedRevision:d.revision})});if(result.applied!==false)throw Error();if(id===seq&&section.isConnected){await load();message.textContent='Draft saved. No channel assignment or delivery changed.';}}
     catch{if(id===seq&&section.isConnected)status.textContent='Draft not confirmed. Refresh before retrying.';}
     finally{save.disabled=false;confirm.checked=false;}
    };
    for(const kind of (d.key==='ticket_parent'?['test','panel']:['test'])){
     const b=el('button',kind==='test'?'Send neutral OPS test':'Publish ticket opening panel'),c=el('input'),l=el('label','Confirm '+kind+' to active channel '+(d.active.channelId??'unavailable')+' ');
     b.type='button';b.className='action secondary';c.type='checkbox';l.append(c);
     const allowed=!!v.actionsConfigured&&d.active.state==='candidate'&&!!d.active.revision&&!!d.active.scope;
     c.disabled=!allowed;b.disabled=true;c.onchange=()=>{b.disabled=!allowed||!c.checked;};
     b.onclick=async()=>{if(!allowed||!c.checked)return;b.disabled=true;c.checked=false;status.textContent='Requesting '+kind+'…';try{await api('/api/activity/admin/discord-service-destination-action',{method:'POST',body:JSON.stringify({key:d.key,kind,expectedRevision:d.active.revision,expectedScope:d.active.scope,confirm:true})});if(id===seq&&section.isConnected){await load();message.textContent='Action queued. Refresh for outcome; do not repeat an unconfirmed send.';}}catch{if(id===seq&&section.isConnected)status.textContent='Action not confirmed or blocked. Review recent attempts before retrying.';}};
     form.append(l,b);
    }
    if(d.consumers.includes('worker')){
     const b=el('button','Send neutral Worker test'),c=el('input'),l=el('label','Confirm Worker test to active channel '+(d.active.channelId??'unavailable')+' ');b.type='button';b.className='action secondary';c.type='checkbox';l.append(c);const allowed=!!v.activationConfigured&&d.active.state==='candidate'&&!!d.active.revision&&!!d.active.scope;c.disabled=!allowed;b.disabled=true;c.onchange=()=>{b.disabled=!allowed||!c.checked;};
     b.onclick=async()=>{if(!allowed||!c.checked)return;b.disabled=true;c.checked=false;status.textContent='Testing Worker route…';try{const r=await api<{state:string;testId:string;messageId:string|null}>('/api/activity/admin/discord-worker-service-test',{method:'POST',body:JSON.stringify({key:d.key,expectedRevision:d.active.revision,expectedScope:d.active.scope,confirm:true})});if(id===seq&&section.isConnected)status.textContent='Worker test: '+r.state+(r.messageId?' · message '+r.messageId:'. Review before retrying.');}catch{if(id===seq&&section.isConnected)status.textContent='Worker test not confirmed. Review deliveries before retrying.';}};form.append(l,b);
    }
    if(d.key==='ticket_parent'){
     const action=el('select'),channelId=el('input'),messageId=el('input'),confirmPanel=el('input'),submit=el('button','Request panel lifecycle action'),label=el('label','Confirm exact bot-owned ticket panel; retirement removes only its opening button. ');
     for(const [value,name] of [['adopt','Adopt existing panel'],['retire','Retire existing panel']]){const o=el('option',name);o.value=value;action.append(o);}
     for(const field of [channelId,messageId]){field.type='text';field.inputMode='numeric';field.pattern='[1-9][0-9]{9,24}';field.maxLength=25;}channelId.value=d.active.channelId??'';messageId.placeholder='Panel message ID';channelId.placeholder='Panel channel ID';confirmPanel.type='checkbox';label.append(confirmPanel);submit.type='button';submit.className='action secondary';
     const allowed=!!v.actionsConfigured&&d.active.state==='candidate'&&!!d.active.revision&&!!d.active.scope;
     const check=()=>{channelId.disabled=action.value==='adopt';if(channelId.disabled)channelId.value=d.active.channelId??'';submit.disabled=!allowed||!confirmPanel.checked||!channelId.value||!messageId.value||!channelId.checkValidity()||!messageId.checkValidity();};action.onchange=()=>{confirmPanel.checked=false;check();};channelId.oninput=check;messageId.oninput=check;confirmPanel.onchange=check;check();
     submit.onclick=async()=>{if(submit.disabled)return;submit.disabled=true;confirmPanel.checked=false;status.textContent='Requesting exact panel action…';try{await api('/api/activity/admin/discord-service-destination-action',{method:'POST',body:JSON.stringify({key:d.key,kind:action.value,expectedRevision:d.active.revision,expectedScope:d.active.scope,targetChannelId:channelId.value,targetMessageId:messageId.value,confirm:true})});await load();message.textContent='Panel action queued. Refresh for its verified outcome.';}catch{status.textContent='Panel action not confirmed. Review before retrying.';}};
     form.append(el('p','For historical panels, enter the original channel and message ID. Adoption is limited to the active channel; retirement is limited to the active or known historical parent.'),action,channelId,messageId,label,submit);
    }
    for(const attempt of d.actions??[])form.append(el('p',attempt.kind+' · '+attempt.state+' · '+attempt.channelId+(attempt.messageId?' · message '+attempt.messageId:'')+' · '+new Date(attempt.requestedAt*1000).toLocaleString()));
    content.append(form);
   }
  }catch{if(id===seq&&section.isConnected)message.textContent='Service destination drafts unavailable. Existing routing unchanged.';}
  finally{if(id===seq&&section.isConnected){reload.disabled=false;reload.textContent='Refresh registration and ticket destinations';}}
 };
 reload.onclick=()=>void load();
}

type DeliveryReviewItem={id:string;key:string;channelId:string;applicationId:string|null;state:string;reviewState:string;startedAt:number;completedAt:number|null;messageId:string|null;attempts:number;kind:string|null;canReconcile:boolean;reconciliation:{disposition:string;observedMessageId:string|null;recordedAt:number;actorTmidNumber:number}|null};
function mountDeliveryReview(section:HTMLElement,api:ActivityApi){
 const button=el('button','Refresh delivery review'),status=el('p'),content=el('div');button.type='button';button.className='action secondary';status.setAttribute('role','status');
 section.replaceChildren(el('h3','Discord delivery review'),el('p','Review failed, in-progress and uncertain attempts across the operational transport and both service consumers. Unconfirmed does not mean unsent. Check the original channel before any deliberate recovery. Record your observation separately from the transport receipt. Nothing is automatically resent. A resolved service test may permit a new, explicitly requested test.'),button,status,content);
 let seq=0;
 const load=async()=>{const n=++seq;button.disabled=true;status.textContent='Loading…';content.replaceChildren();
  try{const r=await api<{schema:string;groups:{source:string;truncated:boolean;items:DeliveryReviewItem[]}[]}>('/api/activity/admin/discord-delivery-review');if(n!==seq||!section.isConnected)return;if(r.schema!=='zenith.discord-delivery-review.v1'||!Array.isArray(r.groups))throw Error();
   for(const g of r.groups){content.append(el('h4',g.source.replace(/_/g,' ')));if(!g.items.length)content.append(el('p','No matching attempts.'));if(g.truncated)content.append(el('p','Showing up to 50 records; more may exist.'));for(const x of g.items){const item=el('div');item.append(el('strong',x.key+' · '+x.reviewState),el('p','Channel '+x.channelId+' · '+new Date(x.startedAt*1000).toLocaleString()+' · '+x.attempts+' attempt(s)'),el('p','Reference '+x.id+(x.applicationId?' · App '+x.applicationId:'')+(x.messageId?' · Message '+x.messageId:'')+(x.reviewState!==x.state?' · Stored state '+x.state:'')));if(x.reconciliation)item.append(el('p','Operator finding: '+x.reconciliation.disposition+(x.reconciliation.observedMessageId?' · observed message '+x.reconciliation.observedMessageId:'')+' · TM'+x.reconciliation.actorTmidNumber+' · '+new Date(x.reconciliation.recordedAt*1000).toLocaleString()));
    if(x.canReconcile){const disposition=el('select'),mid=el('input'),confirm=el('input'),save=el('button','Record finding'),label=el('label','I checked the original channel and understand this is a human observation, not a provider receipt. ');for(const [value,name] of [['closed_no_retry','Close review without another attempt'],['message_found','Matching message found'],['not_found','Matching message not found']]){const o=el('option',name);o.value=value;disposition.append(o);}mid.type='text';mid.inputMode='numeric';mid.pattern='[1-9][0-9]{9,24}';mid.maxLength=25;mid.placeholder='Observed message ID';confirm.type='checkbox';label.append(confirm);save.type='button';save.className='action secondary';save.disabled=true;const update=()=>{mid.disabled=disposition.value!=='message_found';save.disabled=!confirm.checked||(!mid.disabled&&!mid.checkValidity())||(!mid.disabled&&!mid.value);};confirm.onchange=update;disposition.onchange=()=>{confirm.checked=false;update();};mid.oninput=update;update();
     save.onclick=async()=>{if(save.disabled)return;save.disabled=true;confirm.checked=false;status.textContent='Recording finding…';try{await api('/api/activity/admin/discord-delivery-reconcile',{method:'POST',body:JSON.stringify({source:g.source,key:x.key,attemptId:x.id,state:x.state,startedAt:x.startedAt,completedAt:x.completedAt,attempts:x.attempts,channelId:x.channelId,disposition:disposition.value,observedMessageId:mid.disabled?null:mid.value,confirm:true})});await load();status.textContent='Finding recorded. Original delivery unchanged.';}catch{status.textContent='Finding not confirmed. Refresh before retrying.';}};item.append(disposition,mid,label,save);}
    content.append(item);}}
   status.textContent='Review loaded. No deliveries changed.';
  }catch{if(n===seq&&section.isConnected)status.textContent='Delivery review unavailable.';}finally{if(n===seq&&section.isConnected)button.disabled=false;}
 };
 button.onclick=()=>void load();
}
