import type {ActivityApi} from './admin';
import {readableActionError} from './ui-actions';

type SnapshotPreview={ready:boolean;previewHash:string;expectedVersion:number;requiresHistoricalAttestation:boolean;blockers:string[];candidate:unknown;lockedSnapshot:unknown};
type Receipt={submissionId:string;team:string|null;timingStatus:string|null;integrity:string|null};
type Evaluation={status:string;inputRevision:number;reconciliation:{receipts:Receipt[];findings:unknown[]};verification:{findings:unknown[]}};
type Case={revision:number;status:string;input_revision:number|null;staff_inbox_item_id:string|null};
type StaffCase={revision:number;input_revision:number;current_input_revision:number;verdict:string;staff_inbox_item_id:string|null;inbox_status:string|null;claimed_by_tmid_number:number|null;latestActionId:number;history:Array<{action:string;case_revision:number;input_revision:number}>;publication_id:string|null;active_replacement_id?:string|null;result_revision?:number|null;correction_held?:number};
type PushPreview={ready:boolean;previewHash:string;expectedRevision:number;sourceSubmissionId:string;verifierStatus:string;findings:unknown[];blockers:string[]};
type Completion={completed_at:number;revision:number;window_seconds:number;source:string};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function mountVerificationAdmin(section:HTMLElement,api:ActivityApi,onChanged:()=>Promise<void>){
 section.replaceChildren();
 const label=(s:string,n:HTMLElement)=>{const l=el('label',s+' ');l.append(n);return l;};
 const button=(s:string)=>{const b=el('button',s);b.type='button';b.className='action secondary';return b;};
 const match=el('input'),load=button('Load verification'),refresh=button('Refresh verification case'),status=el('p');
 match.placeholder='Match ID';match.maxLength=96;status.setAttribute('role','status');
 const details=el('pre'),snapshotDetails=el('pre'),pushDetails=el('pre');
 for(const n of [details,snapshotDetails,pushDetails])n.style.whiteSpace='pre-wrap';
 const snapshotPreview=button('Preview current configuration'),snapshotLock=button('Lock reviewed snapshot'),snapshotReason=el('input'),attest=el('input'),snapshotConfirm=el('input');
 snapshotReason.maxLength=500;attest.type='checkbox';snapshotConfirm.type='checkbox';
 const completionDate=el('input'),completionReason=el('input'),completionConfirm=el('input'),saveCompletion=button('Record verified completion');
 completionDate.type='datetime-local';completionReason.maxLength=500;completionConfirm.type='checkbox';
 const staffDetails=el('pre'),staffAction=el('select'),staffNote=el('input'),staffConfirm=el('input'),saveStaff=button('Record case action');
 staffDetails.style.whiteSpace='pre-wrap';staffNote.maxLength=500;staffConfirm.type='checkbox';
 for(const value of ['claim','release','waiting','escalate','resolve','reopen']){const option=el('option',value);option.value=value;staffAction.append(option);}
 const receipt=el('select'),pushPreview=button('Preview Admin Push'),pushReason=el('input'),pushConfirm=el('input'),push=button('Confirm Admin Push'),normalConfirm=el('input'),normal=button('Publish passing result');
 pushReason.maxLength=500;pushConfirm.type='checkbox';normalConfirm.type='checkbox';
 section.append(el('h3','Match verification and publication'),el('p','Review actual evidence and findings. Publication is an explicit administrator action; no arbitrary scoreboard can be supplied.'),label('Match ID',match),load,refresh,status,details,
 el('h4','Match-effective configuration'),snapshotPreview,snapshotDetails,label('Reason',snapshotReason),label('I attest this reflects the historical match when required',attest),label('Confirm reviewed configuration',snapshotConfirm),snapshotLock,
 el('h4','Verified completion'),label('Actual completion (your local time)',completionDate),label('Reason',completionReason),label('Confirm independently verified completion',completionConfirm),saveCompletion,
 el('h4','Staff case review'),el('p','Claim the case before recording a decision. Resolution does not override the verifier or change a published result.'),staffDetails,label('Action',staffAction),label('Reason / review note',staffNote),label('Confirm case action',staffConfirm),saveStaff,
 el('h4','Normal publication'),label('Confirm passing result publication',normalConfirm),normal,
 el('h4','Admin Push'),el('p','An administrative override preserves the verifier verdict and findings. Integrity, match scope and unresolved configuration cannot be overridden.'),label('Source receipt',receipt),pushPreview,pushDetails,label('Override reason',pushReason),label('Confirm exact reviewed source and findings',pushConfirm),push);
 let busy=false,loaded='',snapshot:SnapshotPreview|null=null,pendingPush:PushPreview|null=null,evaluation:Evaluation|null=null,stored:Case|null=null,completion:Completion|null=null,completionRevision=0,completionScheduleVersion:number|null=null,staffCase:StaffCase|null=null;
 const endpoint=(suffix='')=>'/api/activity/admin/matches/'+encodeURIComponent(loaded)+'/verification'+suffix;
 const completionEndpoint=()=>'/api/activity/admin/matches/'+encodeURIComponent(loaded)+'/completion';
 const post=<T>(path:string,body:unknown)=>api<T>(path,{method:'POST',body:JSON.stringify(body)});
 function controls(){
  const active=!busy&&loaded!==''&&loaded===match.value.trim();
  match.disabled=busy;load.disabled=busy||!match.value.trim();refresh.disabled=!active;
  snapshotPreview.disabled=!active;snapshotLock.disabled=!active||!snapshot?.ready||!snapshotConfirm.checked||!snapshotReason.value.trim()||(snapshot.requiresHistoricalAttestation&&!attest.checked);
  for(const n of [snapshotReason,attest,snapshotConfirm,completionDate,completionReason,completionConfirm,receipt,pushReason,pushConfirm,normalConfirm])n.disabled=!active;
  saveCompletion.disabled=!active||completionScheduleVersion===null||!completionDate.value||!completionReason.value.trim()||!completionConfirm.checked;
  pushPreview.disabled=!active||!receipt.value;
  push.disabled=!active||!pendingPush?.ready||pendingPush.sourceSubmissionId!==receipt.value||!pushConfirm.checked||!pushReason.value.trim();
  const currentResolution=staffCase?.inbox_status==='resolved'&&staffCase.history[0]?.action==='resolve'&&staffCase.history[0]?.case_revision===stored?.revision&&staffCase.history[0]?.input_revision===stored?.input_revision;
  for(const n of [staffAction,staffNote,staffConfirm])n.disabled=!active||!staffCase?.staff_inbox_item_id;
  saveStaff.disabled=!active||!staffCase?.staff_inbox_item_id||staffCase.input_revision!==staffCase.current_input_revision||!staffNote.value.trim()||!staffConfirm.checked;
  normal.disabled=!active||evaluation?.status!=='pass'||stored?.status!=='pass'||stored.input_revision!==evaluation.inputRevision||!!staffCase?.publication_id||(!!stored.staff_inbox_item_id&&!currentResolution)||!normalConfirm.checked;
 }
 function invalidate(){snapshot=null;pendingPush=null;snapshotConfirm.checked=false;attest.checked=false;pushConfirm.checked=false;normalConfirm.checked=false;completionConfirm.checked=false;staffConfirm.checked=false;snapshotDetails.textContent='';pushDetails.textContent='';}
 async function action(fn:()=>Promise<void>){if(busy)return;busy=true;controls();try{await fn();}catch(e){status.textContent=readableActionError(e);}finally{busy=false;controls();}}
 async function read(){
  invalidate();evaluation=null;stored=null;staffCase=null;staffDetails.textContent='';completion=null;completionRevision=0;completionScheduleVersion=null;
  const response=await api<{evaluation:Evaluation;storedCase:Case|null;staffCase:StaffCase|null}>(endpoint());
  evaluation=response.evaluation;stored=response.storedCase;staffCase=response.staffCase;
  staffDetails.textContent=staffCase?JSON.stringify(staffCase,null,2):"No staff case yet.";
  if(staffCase?.publication_id)staffDetails.textContent+="\nOriginal publication remains immutable; use Result correction review for supersession. Refresh this verification case before previewing a replacement.";
  if(staffCase?.active_replacement_id)staffDetails.textContent+="\nActive replacement revision: "+staffCase.result_revision;
  if(staffCase?.correction_held)staffDetails.textContent+="\nResult under correction hold.";
  details.textContent=JSON.stringify({status:evaluation.status,storedCase:stored,findings:[...evaluation.verification.findings,...evaluation.reconciliation.findings]},null,2);
  receipt.replaceChildren(el('option',''));
  for(const r of evaluation.reconciliation.receipts){const o=el('option',r.submissionId+' · '+(r.team??'uncredited')+' · '+(r.integrity??'unknown'));o.value=r.submissionId;receipt.append(o);}
  const result=await api<{completion:Completion|null;latestRevision:number;scheduleVersion:number}>(completionEndpoint());completion=result.completion;completionRevision=result.latestRevision;completionScheduleVersion=result.scheduleVersion;
  completionDate.value='';
  if(completion){const d=new Date(completion.completed_at*1000);completionDate.value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
  status.textContent=completion?'Completion recorded; submission window '+completion.window_seconds+' seconds.':'Completion not established; timing remains undetermined.';
 }
 match.addEventListener('input',()=>{loaded='';invalidate();evaluation=null;stored=null;staffCase=null;staffDetails.textContent='';completion=null;details.textContent='';receipt.replaceChildren();controls();});
 load.addEventListener('click',()=>void action(async()=>{loaded=match.value.trim();try{await read();}catch(e){loaded='';throw e;}}));
 refresh.addEventListener('click',()=>void action(async()=>{await post(endpoint('/refresh'),{confirm:true});await read();}));
 snapshotPreview.addEventListener('click',()=>void action(async()=>{snapshot=null;snapshotConfirm.checked=false;attest.checked=false;snapshot=await api<SnapshotPreview>(endpoint('/snapshot'));snapshotDetails.textContent=JSON.stringify(snapshot,null,2);}));
 snapshotLock.addEventListener('click',()=>void action(async()=>{if(!snapshot?.ready)return;await post(endpoint('/snapshot'),{confirm:true,reason:snapshotReason.value.trim(),attestHistorical:attest.checked,previewHash:snapshot.previewHash,expectedVersion:snapshot.expectedVersion});await read();status.textContent='Snapshot locked. Refresh the verification case.';}));
 saveCompletion.addEventListener('click',()=>void action(async()=>{const time=Math.floor(new Date(completionDate.value).getTime()/1000);await post(completionEndpoint(),{confirm:true,completedAt:time,reason:completionReason.value.trim(),expectedRevision:completionRevision,expectedScheduleVersion:completionScheduleVersion});await read();}));
 saveStaff.addEventListener('click',()=>void action(async()=>{if(!staffCase)return;await post(endpoint('/staff-action'),{confirm:true,action:staffAction.value,note:staffNote.value.trim(),expectedRevision:staffCase.revision,expectedInputRevision:staffCase.input_revision,expectedActionId:staffCase.latestActionId});staffNote.value='';await read();}));
 receipt.addEventListener('change',()=>{pendingPush=null;pushConfirm.checked=false;pushDetails.textContent='';controls();});
 pushPreview.addEventListener('click',()=>void action(async()=>{pendingPush=null;pushConfirm.checked=false;pendingPush=await post<PushPreview>(endpoint('/push-preview'),{sourceSubmissionId:receipt.value});pushDetails.textContent=JSON.stringify(pendingPush,null,2);}));
 push.addEventListener('click',()=>void action(async()=>{if(!pendingPush?.ready)return;await post(endpoint('/push'),{confirm:true,reason:pushReason.value.trim(),sourceSubmissionId:pendingPush.sourceSubmissionId,expectedRevision:pendingPush.expectedRevision,previewHash:pendingPush.previewHash});invalidate();status.textContent='Administrative publication recorded.';await onChanged();}));
 normal.addEventListener('click',()=>void action(async()=>{if(!stored)return;await post(endpoint('/publish'),{confirm:true,expectedRevision:stored.revision});invalidate();status.textContent='Verified publication recorded.';await onChanged();}));
 for(const n of [snapshotReason,attest,snapshotConfirm,completionDate,completionReason,completionConfirm,pushReason,pushConfirm,normalConfirm,staffAction,staffNote,staffConfirm])n.addEventListener('input',controls);
 controls();
}
