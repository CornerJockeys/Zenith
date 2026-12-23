import type {ActivityApi} from './admin';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
// Fixed operation routes only. All mutation authority, confirmations and revision
// checks remain in the existing backend services; no commissioning switch.
const operations=['validity policy','Elo policy','Elo player initialization','player salary','initial salary placement','season rating opening policy','season rating seed','season rating state','EOS settlement readiness','weekly salary snapshot','salary cap assessment','eligibility cache','eligibility preview','scrim reconciliation','development review','scoring review','FFA observation review','economic reconciliation plan','historical match accounting','historical salary accounting','match room assignment report','room access policy draft','frozen scrim access preview','match pick-ban dry run','match pick-ban team session','scrim interrupted-worker authorization'] as const;
type AdminScope='scrims'|'competition';
const scrimOperations=new Set<(typeof operations)[number]>([
 'validity policy','Elo policy','Elo player initialization','eligibility preview','scrim reconciliation',
 'development review','scoring review','FFA observation review','frozen scrim access preview','scrim interrupted-worker authorization'
]);
type SeasonOption={seasonId:string;name:string;status:string};
type Operation=(typeof operations)[number];
const tasks: readonly {title:string;description:string;actions:readonly Operation[]}[]=[
 {title:'Queue rules',description:'Inspect the recorded rules for a season and queue. These policies are separate from the admission switches above.',actions:['validity policy']},
 {title:'Review a scrim',description:'Look up a scrim in this Activity’s data environment by ID to inspect recordings, disagreements and reviewed results. Sandbox records may not be present here.',actions:['scrim reconciliation','development review','scoring review','FFA observation review']},
 {title:'Ratings & eligibility',description:'Inspect private ratings and eligibility estimates. These records and previews do not activate official ratings or clearance.',actions:['Elo policy','Elo player initialization','eligibility preview']},
 {title:'Advanced recovery',description:'Technical room access and interrupted-worker recovery. Only use with the operations runbook.',actions:['frozen scrim access preview','scrim interrupted-worker authorization']}
];
const taskLabels:Partial<Record<Operation,string>>={
 'validity policy':'Queue validity rules',
 'scrim reconciliation':'Compare submitted recordings',
 'development review':'Development-only evidence review',
 'scoring review':'Reviewed scoring candidate',
 'FFA observation review':'FFA observation review',
 'Elo policy':'Season rating policy',
 'Elo player initialization':'Player rating state',
 'eligibility preview':'Player eligibility preview',
 'frozen scrim access preview':'Frozen room access preview',
 'scrim interrupted-worker authorization':'Authorize interrupted-worker recovery'
};
const taskHelp:Partial<Record<Operation,string>>={
 'validity policy':'View participants per team, maps, qualifying rounds and the recorded credit policy. These settings do not open the queue.',
 'scrim reconciliation':'Read-only comparison of submitted evidence and the frozen scrim plan. Agreement alone does not verify a result.',
 'development review':'Review closed sandbox evidence only. No rating or eligibility credit is awarded.',
 'scoring review':'Inspect a candidate score review. Official score acceptance and competitive credit remain uncommissioned.',
 'FFA observation review':'Preview development-only FFA recorder observations. To record an independently reviewed observation, use the advanced editor: copy previewHash and evidenceRevision as expectedRevision, provide a reason, attestIndependentReview and attestNoCredit. It never grants credit.',
 'Elo policy':'Compare the effective rating policy with the latest recorded revision. Administrator access only.',
 'Elo player initialization':'Check whether a player has an initial rating; the live application of that rating is not enabled here.',
 'eligibility preview':'Check candidate points, expiry and remaining requirements. This is not an official eligibility decision.',
 'frozen scrim access preview':'Inspect a frozen access-policy revision. This does not grant access to a room.',
 'scrim interrupted-worker authorization':'Requires an actually stopped worker and exact PostgreSQL journal ID. A recorded authorization expires after ten minutes; never retry the provider from this screen.'
};
const record=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
function showSummary(host:HTMLElement,value:unknown){
 host.replaceChildren();
 const fields=(data:Record<string,unknown>,keys:readonly string[],heading?:string)=>{
  const dl=el('dl');let n=0;
  for(const key of keys){if(!Object.hasOwn(data,key))continue;const v=data[key];if(v!==null&&typeof v!=='string'&&typeof v!=='number'&&typeof v!=='boolean')continue;
   const name=key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,x=>x.toUpperCase());
   const text=v===null?'Not recorded':typeof v==='boolean'?(v?'Yes':'No'):key.endsWith('At')&&typeof v==='number'&&v>0?new Date(v*1000).toLocaleString():String(v).replace(/_/g,' ');
   dl.append(el('dt',name),el('dd',text));n++;
  }
  if(n){if(heading)host.append(el('h4',heading));host.append(dl);}
 };
 const obj=record(value);if(!obj){host.append(el('p','No record returned.'));return;}
 for(const key of ['effective','latest'] as const){
  if(!Object.hasOwn(obj,key))continue;
  host.append(el('h4',key==='effective'?'Currently effective':'Latest recorded revision'));
  const item=record(obj[key]);if(!item){host.append(el('p','No policy recorded.'));continue;}
  fields(item,['revision','effectiveAt','reason']);
  const rules=record(item.rules)??record(item.policy);if(rules)fields(rules,Object.keys(rules));
 }
 fields(obj,['status','ready','reviewReady','acceptanceReady','competitiveCreditAllowed','liveRatingApplicationAvailable','candidateEligible','officialEligible','enforcementAllowed','requiredPoints','activePoints','pointsNeeded','qualifyingScrims','eligibleThrough','daysRemaining']);
 const review=record(obj.review);if(review)fields(review,['status','evidenceRevision','recordedAt','reason'],'Existing review');
 const entry=record(obj.entry);if(entry)fields(entry,['rating','elo','ratingAfter','sequence','policyRevision'],'Rating entry');
 const preview=record(obj.preview);if(preview)fields(preview,['scrimId','seasonId','queueKey','policy','evidenceRevision'],'Review scope');
 const report=record(obj.report)??obj;
 if(Array.isArray(report.receipts))host.append(el('p',report.receipts.length+' submitted recording'+(report.receipts.length===1?'':'s')+'.'));
 const receiptStatus=record(report.activation);if(receiptStatus)fields(receiptStatus,['status','confirmed','activatedAt'],'Activation evidence');
 for(const key of ['blockers','acceptanceBlockers','issues'] as const){
  const items=obj[key];if(!Array.isArray(items)||!items.length)continue;
  const list=el('ul');for(const item of items.slice(0,32)){
   const code=typeof item==='string'?item:record(item)?.code;if(typeof code==='string')list.append(el('li',code.replace(/_/g,' ')));
  }
  if(list.childNodes.length)host.append(el('h4',key==='issues'?'Issues':'Requirements not met'),list);
 }
 if(!host.childNodes.length)host.append(el('p','Record loaded. Expand technical details to inspect the evidence.'));
}
export function mountScrimEconomyAdmin(section:HTMLElement,api:ActivityApi,scope:AdminScope,seasons:readonly SeasonOption[]=[]){
 const action=el('select'),season=scope==='scrims'?el('select'):el('input'),division=el('input'),player=el('input'),queue=el('input'),kind=el('select'),scrim=el('input'),calendar=el('input'),week=el('input'),franchise=el('input'),asOf=el('input'),policy=el('input'),revision=el('input'),body=el('textarea'),confirm=el('input'),read=el('button','Load current data'),write=el('button','Submit confirmed operation'),status=el('p'),output=el('pre');
 for(const v of operations.filter(v=>scrimOperations.has(v)===(scope==='scrims'))){const o=el('option',v);o.value=v;action.append(o);}
 if(scope==='scrims'&&season instanceof HTMLSelectElement){
  const placeholder=el('option','Choose season');placeholder.value='';season.append(placeholder);
  for(const item of seasons){const option=el('option',item.name+' · '+item.status);option.value=item.seasonId;season.append(option);}
  const active=seasons.filter(s=>s.status==='active');if(active.length===1)season.value=active[0].seasonId;
 }
 for(const v of ['competitive','casual','development']){const o=el('option',v);o.value=v;kind.append(o);}
 const label=(s:string,n:HTMLElement)=>{const l=el('label',s+' ');l.append(n);return l;};
 confirm.type='checkbox';body.rows=9;body.style.width='100%';body.value='{}';output.style.whiteSpace='pre-wrap';status.setAttribute('role','status');read.type=write.type='button';read.className=write.className='action secondary';
 const segment=(s:string)=>{if(!/^[A-Za-z0-9._:-]{1,120}$/.test(s)||s==='.'||s==='..')throw Error('Enter a valid required scope identifier.');return encodeURIComponent(s);};
 const route=(writing:boolean)=>{
  const root='/api/activity/admin/',s=()=>segment(season.value.trim()),p=()=>segment(player.value.trim()),q=()=>segment(queue.value.trim()),d=()=>segment(division.value.trim()),r=()=>segment(scrim.value.trim()),w=()=>segment(week.value.trim()),c=()=>segment(calendar.value.trim());
  switch(action.value){
   case 'validity policy':return root+'scrim-validity/'+s()+'/'+q()+'/'+kind.value;
   case 'Elo policy':return root+'elo/'+s()+'/policy';
   case 'Elo player initialization':return root+'elo/'+s()+'/players/'+p()+(writing?'/initialize':'');
   case 'season rating opening policy':return root+'season-rating/'+s()+'/policy';
   case 'EOS settlement readiness':return root+'season-rating/'+s()+'/settlement-readiness';
   case 'season rating state':return root+'season-rating/'+s()+'/players/'+p()+'/state';
   case 'season rating seed':return root+'season-rating/'+s()+'/players/'+p()+(writing?'':'/preview');
   case 'initial salary placement':return root+'placement/'+s()+'/players/'+p()+'/preview';
   case 'player salary':return root+'salary/'+s()+'/players/'+p();
   case 'weekly salary snapshot':return root+'salary/'+s()+'/weeks/'+c()+'/'+w();
   case 'salary cap assessment':return root+'salary/'+s()+'/weeks/'+c()+'/'+w()+'/caps/'+d()+'/'+segment(franchise.value.trim())+'?'+new URLSearchParams({asOf:asOf.value.trim()});
   case 'eligibility cache':return root+'competition/eligibility-cache?'+new URLSearchParams({seasonId:season.value.trim(),division:division.value.trim()});
   case 'eligibility preview':return root+'scrim-eligibility/'+s()+'/'+d()+'/players/'+p();
   case 'scrim reconciliation':return root+'scrims/'+r()+'/reconciliation';
   case 'development review':return root+'scrims/'+r()+'/development-review';
   case 'FFA observation review':return root+'scrims/'+r()+'/ffa-observation-review'+(writing?'':'/preview');
   case 'scoring review':return root+'scrims/'+r()+'/scoring-review';
   case 'economic reconciliation plan':return root+'economy-reconciliation/'+s();
   case 'historical match accounting':return root+'historical-accounting/match/'+r();
   case 'historical salary accounting':return root+'historical-accounting/salary/'+s()+'/'+c()+'/'+w();
   case 'match room assignment report':return root+'room-assignments/matches/'+r();
   case 'room access policy draft':return root+'room-access-drafts/'+s()+'/'+segment(policy.value.trim());
   case 'frozen scrim access preview':return root+'room-access-drafts/'+s()+'/'+segment(policy.value.trim())+'/scrims/'+r()+'?'+new URLSearchParams({revision:revision.value.trim()});
   case 'scrim interrupted-worker authorization':return root+'room-interruptions/'+r();
   case 'match pick-ban team session':return root+'pick-ban-team/'+r();
   case 'match pick-ban dry run':return root+'pick-ban-drafts/'+r()+(revision.value.trim()?'?'+new URLSearchParams({scheduleVersion:revision.value.trim()}):'');
   default:throw Error('Unknown operation.');
  }
 };
 const readOnly=new Set(['EOS settlement readiness','season rating state','initial salary placement','salary cap assessment','eligibility cache','eligibility preview','scrim reconciliation','frozen scrim access preview']);
 let busy=false,loaded:string|null=null;
 const summary=el('div'),details=el('details'),advanced=el('details'),helper=el('p'),fieldHost=el('div');
 const reason=el('textarea'),independent=el('input'),developmentOnly=el('input'),accept=el('button','Record development-only review'),guided=el('div');
 reason.rows=3;reason.maxLength=500;independent.type=developmentOnly.type='checkbox';accept.type='button';accept.className='action secondary';
 let reviewed:Record<string,unknown>|null=null;
 const clearReview=()=>{reviewed=null;reason.value='';independent.checked=developmentOnly.checked=false;accept.disabled=true;guided.hidden=true;};
 const reset=()=>{if(scope==='scrims')status.textContent='';loaded=null;confirm.checked=false;write.disabled=true;output.textContent='';summary.replaceChildren();details.hidden=true;details.open=false;advanced.open=false;clearReview();if(scope==='scrims')body.value='{}';};
 const controls=[action,season,division,player,queue,kind,scrim,calendar,week,franchise,asOf,policy,revision];
 const categories=el('div');categories.className='admin-subsection';
 const fieldsByAction:Partial<Record<Operation,HTMLElement[]>>={
  'validity policy':[season,queue,kind], 'Elo policy':[season], 'Elo player initialization':[season,player],
  'eligibility preview':[season,division,player], 'scrim reconciliation':[scrim], 'development review':[scrim], 'scoring review':[scrim], 'FFA observation review':[scrim],
  'frozen scrim access preview':[season,policy,scrim,revision], 'scrim interrupted-worker authorization':[scrim]
 };
 const labels=new Map<HTMLElement,string>([[season,'Season'],[division,'Division'],[player,'Player TMID (number only)'],[queue,'Queue key'],[kind,'Scrim kind'],[scrim,'Scrim ID'],[policy,'Access policy ID'],[revision,'Policy revision']]);
 const displayResult=(result:unknown)=>{
  output.textContent=JSON.stringify(result,null,2);
  if(scope!=='scrims')return;
  showSummary(summary,result);details.hidden=false;details.open=false;clearReview();
  const obj=record(result);
  if(action.value==='development review'&&obj?.ready===true&&!obj.review&&typeof obj.previewHash==='string'&&Number.isSafeInteger(record(obj.preview)?.evidenceRevision)){
   reviewed=obj;guided.hidden=false;accept.disabled=false;
  }
 };
 const chooseAction=()=>{
  reset();const op=action.value as Operation;
  helper.textContent=taskHelp[op]??'';
  fieldHost.replaceChildren(...(fieldsByAction[op]??[]).map(n=>label(labels.get(n)??'',n)));
  advanced.hidden=readOnly.has(op)||op==='development review';
  read.textContent=op==='development review'?'Load evidence for review':'Load '+(taskLabels[op]??op).toLowerCase();
 };
 for(const n of controls)n.addEventListener('input',()=>{if(scope==='scrims'&&n===action)chooseAction();else reset();});
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;busy=true;read.disabled=write.disabled=accept.disabled=true;status.textContent='Working…';
  if(scope==='scrims'){for(const n of controls)n.disabled=true;for(const b of categories.querySelectorAll('button'))b.disabled=true;reason.disabled=independent.disabled=developmentOnly.disabled=confirm.disabled=body.disabled=true;}
  try{await fn();status.textContent='Complete.';}catch(e){status.textContent=e instanceof Error?e.message:'Operation unavailable.';}finally{
   busy=false;read.disabled=false;write.disabled=readOnly.has(action.value)||!loaded;accept.disabled=!reviewed||!loaded;
   if(scope==='scrims'){for(const n of controls)n.disabled=false;for(const b of categories.querySelectorAll('button'))b.disabled=false;reason.disabled=independent.disabled=developmentOnly.disabled=confirm.disabled=body.disabled=false;}
  }
 };
 read.onclick=()=>void run(async()=>{if(scope==='scrims'){reset();status.textContent='Working…';}else{loaded=null;confirm.checked=false;}const path=route(false);const historical=action.value==='historical match accounting'||action.value==='historical salary accounting';const result=action.value==='FFA observation review'?await api(path,{method:'POST',body:'{}'}):(action.value==='initial salary placement'||action.value==='season rating seed')?await api(path,{method:'POST',body:JSON.stringify(JSON.parse(body.value))}):historical?await api(path+'/preview',{method:'POST',body:JSON.stringify({selection:JSON.parse(body.value).selection??null})}):await api(path);if(route(false)!==path)return;displayResult(result);loaded=path;});
 write.onclick=()=>void run(async()=>{if(readOnly.has(action.value)||loaded!==route(false)||!confirm.checked)throw Error('Load and review the same scope, then confirm.');const input=JSON.parse(body.value);if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Operation JSON must be an object.');input.confirm=true;if(action.value==='economic reconciliation plan')input.attestNoCredit=true;if(action.value==='historical match accounting'||action.value==='historical salary accounting')input.attestNoPromotion=true;confirm.checked=false;loaded=null;displayResult(await api(route(true),{method:'POST',body:JSON.stringify(input)}));});
 if(scope==='scrims'){
  const heading=el('h3','Scrim rules and reviews');
  const intro=el('p','Choose the task you need. Routine reads never modify records. Production policies and closed-beta admission are separate.');
  const groupButtons=el('div'),description=el('p');groupButtons.className='scrim-task-nav';fieldHost.className='inline-form';summary.className='scrim-task-summary';guided.className='scrim-task-review';details.className=advanced.className='scrim-task-detail';categories.append(groupButtons,description);
  const opLabel=label('Task',action);opLabel.className='scrim-task-select';
  const group=(index:number)=>{
   const task=tasks[index];description.textContent=task.description;
   for(const b of groupButtons.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.task===String(index)));
   action.replaceChildren(...task.actions.map(v=>{const o=el('option',taskLabels[v]??v);o.value=v;return o;}));
   opLabel.hidden=task.actions.length===1;chooseAction();
  };
  tasks.forEach((task,index)=>{const b=el('button',task.title);b.type='button';b.className='action secondary';b.dataset.task=String(index);b.onclick=()=>group(index);groupButtons.append(b);});
  details.append(el('summary','Technical details'),output);
  advanced.append(el('summary','Advanced reviewed operation'),el('p','For approved technical changes only. Load the exact record first. Follow the action-specific runbook and supply the required revision, effective time, reason and evidence. No live credit activation.'),label('Operation JSON',body),label('Confirm reviewed operation',confirm),write);
  guided.append(el('h4','Record a development-only review'),label('Review reason',reason),label('I reviewed independent recordings and evidence',independent),label('I confirm this is development-only and awards no competitive credit',developmentOnly),accept);
  accept.onclick=()=>void run(async()=>{
   if(!reviewed||loaded!==route(false)||!independent.checked||!developmentOnly.checked||!reason.value.trim())throw Error('Review the evidence, enter a reason and confirm both attestations.');
   const input={confirm:true,attestIndependentEvidence:true,attestDevelopmentOnly:true,expectedRevision:record(reviewed.preview)?.evidenceRevision,previewHash:reviewed.previewHash,reason:reason.value.trim()};
   loaded=null;clearReview();displayResult(await api(route(true),{method:'POST',body:JSON.stringify(input)}));
  });
  section.replaceChildren(heading,intro,categories,opLabel,helper,fieldHost,read,status,summary,details,guided,advanced);
  group(0);return;
 }
 section.replaceChildren(el('h3','Shared competition accounting and room policy'),el('p','Advanced controls for explicitly reviewed policies and records. Read the current scope first, then supply the action-specific JSON with required revision, effective time and reason. No policy defaults or live credit activation. Economic reconciliation plans are non-authoritative; saving one does not change a ledger. Historical accounting uses optional selection JSON for salary cutoff and cap comparison; copy previewHash and retain the same selection to save. Room reports are not native provider verification and do not authorize joining; never submit passwords or join links. Access policy drafts and pick-ban dry runs are non-authoritative; they do not grant team control or install official maps. For team pick-ban, explicitly review and authorize approved rules and staff positions before opening; use operation lock with the completed exact map order to finalize. Interrupted-worker authorization is valid for ten minutes, requires actual stopped workers and an exact PG journal ID; use the local operations command, never a provider retry. Initial salary placement is a read-only preview: supply policy and staff-reviewed TM.IO evidence in Operation JSON, then Load current data. A candidate is not a salary assignment. Season rating opening policy requires explicit approval of calibration and FFA settings. For a season rating seed, preview the evidence with expectedPolicyRevision, then copy evidenceSha256 into expectedEvidenceSha256 and candidate.rating into expectedRating before confirming; the server recomputes the result. Both writes are disabled by default. EOS settlement readiness shows outstanding source and commissioning blockers; no close, salary, or archive action is enabled. Existing Elo ledger is private to administrators.'),label('Operation',action),label('Season ID',season),label('Division',division),label('Player TMID number',player),label('Queue key',queue),label('Scrim kind',kind),label('Scrim / match ID',scrim),label('Calendar revision',calendar),label('Week key',week),label('Franchise key',franchise),label('As-of epoch seconds (cap assessment)',asOf),label('Access policy ID',policy),label('Policy revision / historical schedule version (optional for pick-ban)',revision),read,output,label('Operation JSON',body),label('Confirm reviewed operation',confirm),write,status);reset();
}
