import type {ActivityApi} from './admin';
import {readableActionError} from './ui-actions';
type Season={seasonId:string;name:string};
type Fixture={matchId:string;roundKey:string;division:string|null;homeTeamKey:string;awayTeamKey:string;status:string;roomNumber:string|null;revision:number;scheduleVersion:number};
type ImportReview={ready:boolean;issues:Array<{row:number;error:string}>;rows:unknown[];contentHash:string|null};
type Notice={eventId:string;matchId:string;kind:string;state:string;attempts:number;lastError:string|null};
type Checkin={matchId:string;scheduleVersion:number;state:string;attempts:number};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function mountFixtureManagement(section:HTMLElement,api:ActivityApi,seasons:Season[],onChanged:()=>Promise<void>){
 const endpoint=(s:string)=>'/api/activity/admin/fixtures/'+s;
 const post=<T>(s:string,body:unknown)=>api<T>(endpoint(s),{method:'POST',body:JSON.stringify(body)});
 const label=(s:string,n:HTMLElement)=>{const l=el('label',s+' ');l.append(n);return l;};
 const button=(s:string)=>{const b=el('button',s);b.type='button';b.className='action secondary';return b;};
 const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const importer=el('textarea'),preview=button('Preview import'),commit=button('Create drafts'),confirmImport=el('input');
 importer.rows=8;importer.style.width='100%';importer.placeholder='[{"seasonId":"...","roundKey":"week-1","division":"2v2","homeTeamKey":"...","awayTeamKey":"..."}]';confirmImport.type='checkbox';
 section.append(el('h3','Bulk fixture import'),el('p','Paste a JSON array of up to 100 fixture drafts. Blank fields are allowed; imported drafts never become official matches automatically.'),status,importer,preview,label('Confirm creation of reviewed drafts',confirmImport),commit);
 const season=el('select');for(const s of seasons){const o=el('option',s.name);o.value=s.seasonId;season.append(o);}
 const division=el('input');division.placeholder='Division key';const audit=button('Audit regular season'),load=button('Load published fixtures'),report=el('pre');report.style.whiteSpace='pre-wrap';
 const picker=el('select'),room=el('input'),reason=el('input'),confirm=el('input'),saveRoom=button('Correct room number'),cancel=button('Cancel fixture');confirm.type='checkbox';room.maxLength=64;reason.maxLength=500;
 const selectRow=el('div');selectRow.className='inline-form';selectRow.append(label('Season',season),label('Division',division),audit,load);
 section.append(el('h3','Published fixture administration'),selectRow,report,label('Fixture',picker),label('Manual room number',room),label('Audit reason',reason),label('Confirm correction or cancellation',confirm),saveRoom,cancel,el('p','Fixture identities stay immutable. Cancellation and room corrections are blocked after match activity or evidence exists.'));
 const refreshDelivery=button('Refresh delivery queue'),deliveryPicker=el('select'),deliveryReason=el('input'),deliveryConfirm=el('input'),retry=button('Retry failed delivery');deliveryReason.maxLength=500;deliveryConfirm.type='checkbox';
 section.append(el('h3','Scheduling delivery recovery'),refreshDelivery,label('Failed delivery',deliveryPicker),label('Reason',deliveryReason),label('Confirm retry',deliveryConfirm),retry);
 let review:ImportReview|null=null,batchId='',fixtures:Fixture[]=[],deliveries:Array<{title:string;body:unknown}>=[],busy=false;
 const selected=()=>fixtures.find(f=>f.matchId===picker.value);
 function controls(){
 for(const n of [importer,preview,confirmImport,season,division,audit,load,picker,room,reason,confirm,refreshDelivery,deliveryPicker,deliveryReason,deliveryConfirm])n.disabled=busy;
 commit.disabled=busy||!review?.ready||!confirmImport.checked;
 const f=selected();saveRoom.disabled=cancel.disabled=busy||!f||['played','cancelled'].includes(f.status)||!confirm.checked||!reason.value.trim();
 retry.disabled=busy||deliveryPicker.value===''||!deliveryReason.value.trim()||!deliveryConfirm.checked;
 }
 async function action(fn:()=>Promise<void>){if(busy)return;busy=true;controls();try{await fn();}catch(e){status.textContent=readableActionError(e);}finally{busy=false;controls();}}
 importer.addEventListener('input',()=>{review=null;confirmImport.checked=false;controls();});confirmImport.addEventListener('change',controls);
 preview.addEventListener('click',()=>void action(async()=>{review=null;confirmImport.checked=false;const rows:unknown=JSON.parse(importer.value);review=await post<ImportReview>('import-preview',{rows});batchId=crypto.randomUUID();status.textContent=review.ready?review.rows.length+' valid draft rows ready for import.':JSON.stringify(review.issues);}));
 commit.addEventListener('click',()=>void action(async()=>{if(!review?.ready||!confirmImport.checked)return;const result=await post<{draftIds:string[]}>('import',{rows:review.rows,contentHash:review.contentHash,batchId,confirm:true});review=null;confirmImport.checked=false;status.textContent=result.draftIds.length+' drafts imported. Refresh the draft list to review.';}));
 async function loadFixtures(){const r=await post<{fixtures:Fixture[];truncated:boolean}>('fixture-list',{seasonId:season.value});fixtures=r.fixtures;picker.replaceChildren();for(const f of fixtures){const o=el('option',f.roundKey+' · '+f.homeTeamKey+' vs '+f.awayTeamKey+' · '+f.status);o.value=f.matchId;picker.append(o);}fill();status.textContent=fixtures.length+' fixtures loaded'+(r.truncated?' (truncated)':'');}
 function fill(){room.value=selected()?.roomNumber??'';confirm.checked=false;reason.value='';controls();}
 season.addEventListener('change',()=>{fixtures=[];picker.replaceChildren();report.textContent='';fill();});
 picker.addEventListener('change',fill);for(const n of [room,reason,confirm,deliveryReason,deliveryConfirm,deliveryPicker])n.addEventListener('input',controls);
 load.addEventListener('click',()=>void action(loadFixtures));
 audit.addEventListener('click',()=>void action(async()=>{const r=await post<{valid:boolean;fixtureCount:number;issues:unknown[];truncated:boolean}>('audit',{seasonId:season.value,division:division.value.trim()});report.textContent=(r.valid?'Valid schedule':'Schedule has findings')+' · '+r.fixtureCount+' fixtures\n'+JSON.stringify(r.issues,null,2)+(r.truncated?'\nFindings truncated.':'');}));
 for(const [b,kind] of [[saveRoom,'room'],[cancel,'cancel']] as const)b.addEventListener('click',()=>void action(async()=>{const f=selected();if(!f||!confirm.checked)return;await post('fixture-action',{matchId:f.matchId,expectedRevision:f.revision,expectedScheduleVersion:f.scheduleVersion,kind,reason:reason.value.trim(),roomNumber:room.value.trim()||null,confirm:true});await loadFixtures();await onChanged();}));
 async function loadDelivery(){const r=await api<{notices:Notice[];checkins:Checkin[]}>(endpoint('delivery'));deliveries=[...r.notices.filter(n=>n.state==='failed').map(n=>({title:n.kind+' · '+n.matchId+' · '+n.attempts+' attempts',body:{kind:'notice',eventId:n.eventId}})),...r.checkins.filter(n=>n.state==='failed'&&n.attempts>=8).map(n=>({title:'Check-in · '+n.matchId+' · '+n.attempts+' attempts',body:{kind:'checkin',matchId:n.matchId,scheduleVersion:n.scheduleVersion}}))];deliveryPicker.replaceChildren();const none=el('option','Choose failed delivery');none.value='';deliveryPicker.append(none);for(const [i,d] of deliveries.entries()){const o=el('option',d.title);o.value=String(i);deliveryPicker.append(o);}deliveryConfirm.checked=false;status.textContent=r.notices.length+' pending/failed schedule notices; '+r.checkins.length+' pending/failed check-ins.';}
 refreshDelivery.addEventListener('click',()=>void action(loadDelivery));
 retry.addEventListener('click',()=>void action(async()=>{const d=deliveries[Number(deliveryPicker.value)];if(!d||!deliveryConfirm.checked)return;await post('delivery-retry',{...(d.body as object),reason:deliveryReason.value.trim(),confirm:true});await loadDelivery();status.textContent='Delivery queued for recovery.';}));
 controls();
}
