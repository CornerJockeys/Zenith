import type {ActivityApi} from './admin';
import {readableActionError} from './ui-actions';
type Season={seasonId:string;name:string};
type Team={franchiseKey:string;displayName:string;status:string};
type Fields={seasonId:string|null;stage:string|null;roundKey:string|null;division:string|null;homeTeamKey:string|null;awayTeamKey:string|null;scheduledStartAt:number|null;roomNumber:string|null};
type Draft={draftId:string;revision:number;status:string;fields:Fields;matchId:string|null};
type Preview=Draft&{ready:boolean;issues:string[];calendarRevision:number};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function mountFixtureDrafts(section:HTMLElement,api:ActivityApi,seasons:Season[],teams:Team[],onChanged:()=>Promise<void>){
 section.append(el('h3','Manual fixture drafts'),el('p','Save an incomplete fixture without adding it to the official schedule. Publish only after the preview validates all required fields.'));
 const picker=el('select'),next=el('button','Next page'),reload=el('button','Refresh'),fresh=el('button','New draft');
 const season=el('select'),stage=el('input'),week=el('input'),division=el('input'),home=el('select'),away=el('select'),time=el('input'),room=el('input');
 const save=el('button','Save draft'),preview=el('button','Validate draft'),publish=el('button','Publish fixture'),cancel=el('button','Cancel draft'),confirm=el('input'),status=el('p');
 const buttons=[next,reload,fresh,save,preview,publish,cancel];for(const b of buttons){b.type='button';b.className='action secondary';}publish.className='action primary';
 const label=(text:string,control:HTMLElement)=>{const n=el('label',text+' ');n.append(control);return n;};
 function option(select:HTMLSelectElement,value:string,label:string){const o=el('option',label);o.value=value;select.append(o);}
 option(season,'','Unassigned');for(const s of seasons)option(season,s.seasonId,s.name);
 for(const s of [home,away]){option(s,'','Unassigned');for(const t of teams)option(s,t.franchiseKey,t.displayName+(t.status!=='active'?' (inactive)':''));}
 for(const n of [stage,week,division,room])n.maxLength=64;stage.placeholder='regular';time.type='datetime-local';confirm.type='checkbox';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const top=el('div');top.className='inline-form';top.append(label('Draft',picker),fresh,reload,next);
 const form=el('div');form.className='inline-form';form.append(label('Season',season),label('Stage (optional)',stage),label('Competitive week',week),label('Division',division),label('Home',home),label('Away',away),label('Official time (local, optional)',time),label('Manual room number (optional)',room));
 const actions=el('div');actions.className='inline-form';actions.append(save,preview,label('Confirm publish or cancel',confirm),publish,cancel);
 section.append(top,status,form,actions);
 let rows:Draft[]=[],draft:Draft|null=null,review:Preview|null=null,busy=false,dirty=false,cursor:string|null=null;
 const controls=[season,stage,week,division,home,away,time,room];
 function update(){
  const editable=!draft||draft.status==='draft';
  for(const control of controls)control.disabled=busy||!editable;
  picker.disabled=reload.disabled=fresh.disabled=busy;next.disabled=busy||!cursor;
  save.disabled=busy||!editable||(!dirty&&!!draft);
  preview.disabled=busy||!draft||!editable||dirty;
  confirm.disabled=busy||!draft||!editable||dirty;
  publish.disabled=busy||dirty||!review?.ready||!confirm.checked;
  cancel.disabled=busy||dirty||!draft||!editable||!confirm.checked;
 }
 function resetReview(){review=null;confirm.checked=false;}
 function selectValue(control:HTMLSelectElement,value:string|null){if(value&&!Array.from(control.options).some(o=>o.value===value))option(control,value,value+' (unknown)');control.value=value??'';}
 function localDate(t:number|null){if(t===null)return '';const d=new Date(t*1000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
 function fill(d:Draft|null){draft=d;dirty=false;resetReview();const f=d?.fields;selectValue(season,f?.seasonId??null);selectValue(home,f?.homeTeamKey??null);selectValue(away,f?.awayTeamKey??null);
  stage.value=f?.stage??'';week.value=f?.roundKey??'';division.value=f?.division??'';room.value=f?.roomNumber??'';time.value=localDate(f?.scheduledStartAt??null);
  picker.value=d?.draftId??'';status.textContent=d?'Revision '+d.revision+' · '+d.status+(d.matchId?' · '+d.matchId:''):'New unsaved draft';update();
 }
 const endpoint=(s:string)=>'/api/activity/admin/fixtures/'+s;
 const post=<T>(s:string,body:unknown)=>api<T>(endpoint(s),{method:'POST',body:JSON.stringify(body)});
 async function action(fn:()=>Promise<void>){if(busy)return;busy=true;update();try{await fn();}catch(e){status.textContent=readableActionError(e);}finally{busy=false;update();}}
 async function read(after:string|null=null,selected:Draft|null=null){const data=await api<{drafts:Draft[];nextCursor:string|null}>(endpoint('drafts')+(after?'?after='+encodeURIComponent(after):''));rows=data.drafts;cursor=data.nextCursor;
  if(selected&&!rows.some(d=>d.draftId===selected.draftId))rows.unshift(selected);
  picker.replaceChildren();option(picker,'','New draft');for(const d of rows)option(picker,d.draftId,(d.fields.homeTeamKey??'?')+' vs '+(d.fields.awayTeamKey??'?')+' · '+(d.fields.roundKey??'unassigned')+' · '+d.status+' · '+d.draftId.slice(0,8));
  fill(selected??null);
 }
 function data():Fields{const v=(s:HTMLInputElement|HTMLSelectElement)=>s.value.trim()||null;const unix=time.value?Math.floor(new Date(time.value).getTime()/1000):null;if(unix!==null&&!Number.isSafeInteger(unix))throw Error('Invalid local match time');
 return {seasonId:v(season),stage:v(stage),roundKey:v(week),division:v(division),homeTeamKey:v(home),awayTeamKey:v(away),scheduledStartAt:unix,roomNumber:v(room)};}
 for(const control of controls)control.addEventListener('input',()=>{dirty=true;resetReview();update();});
 confirm.addEventListener('change',update);
 picker.addEventListener('change',()=>{if(dirty&&!window.confirm('Discard unsaved edits?')){picker.value=draft?.draftId??'';return;}fill(rows.find(d=>d.draftId===picker.value)??null);});
 fresh.addEventListener('click',()=>{if(!dirty||window.confirm('Discard unsaved edits?'))fill(null);});
 reload.addEventListener('click',()=>{if(!dirty||window.confirm('Discard unsaved edits?'))void action(()=>read());});
 next.addEventListener('click',()=>{if(!dirty||window.confirm('Discard unsaved edits?'))void action(()=>read(cursor));});
 save.addEventListener('click',()=>void action(async()=>{const d=await post<Draft>('drafts',{draftId:draft?.draftId,expectedRevision:draft?.revision??0,fields:data()});await read(null,d);}));
 preview.addEventListener('click',()=>void action(async()=>{if(!draft||dirty)return;resetReview();review=await post<Preview>('draft-preview',{draftId:draft.draftId,expectedRevision:draft.revision});status.textContent=review.ready?'Ready to publish this revision.':review.issues.join(' · ');}));
 publish.addEventListener('click',()=>void action(async()=>{if(!review?.ready||dirty||!confirm.checked)return;const d=await post<Draft>('draft-publish',{draftId:review.draftId,expectedRevision:review.revision,expectedCalendarRevision:review.calendarRevision,confirm:true});await read(null,d);await onChanged();}));
 cancel.addEventListener('click',()=>void action(async()=>{if(!draft||dirty||!confirm.checked)return;const d=await post<Draft>('draft-cancel',{draftId:draft.draftId,expectedRevision:draft.revision,confirm:true});await read(null,d);}));
 update();void action(()=>read());
}
