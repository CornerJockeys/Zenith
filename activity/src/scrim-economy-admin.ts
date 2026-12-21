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
export function mountScrimEconomyAdmin(section:HTMLElement,api:ActivityApi,scope:AdminScope){
 const action=el('select'),season=el('input'),division=el('input'),player=el('input'),queue=el('input'),kind=el('select'),scrim=el('input'),calendar=el('input'),week=el('input'),franchise=el('input'),asOf=el('input'),policy=el('input'),revision=el('input'),body=el('textarea'),confirm=el('input'),read=el('button','Load current data'),write=el('button','Submit confirmed operation'),status=el('p'),output=el('pre');
 for(const v of operations.filter(v=>scrimOperations.has(v)===(scope==='scrims'))){const o=el('option',v);o.value=v;action.append(o);}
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
 const reset=()=>{loaded=null;confirm.checked=false;write.disabled=true;output.textContent='';};
 for(const n of [action,season,division,player,queue,kind,scrim,calendar,week,franchise,asOf,policy,revision])n.addEventListener('input',reset);
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;busy=true;read.disabled=write.disabled=true;status.textContent='Working…';try{await fn();status.textContent='Complete.';}catch(e){status.textContent=e instanceof Error?e.message:'Operation unavailable.';}finally{busy=false;read.disabled=false;write.disabled=readOnly.has(action.value)||!loaded;}};
 read.onclick=()=>void run(async()=>{loaded=null;confirm.checked=false;const path=route(false);const historical=action.value==='historical match accounting'||action.value==='historical salary accounting';const result=action.value==='FFA observation review'?await api(path,{method:'POST',body:'{}'}):(action.value==='initial salary placement'||action.value==='season rating seed')?await api(path,{method:'POST',body:JSON.stringify(JSON.parse(body.value))}):historical?await api(path+'/preview',{method:'POST',body:JSON.stringify({selection:JSON.parse(body.value).selection??null})}):await api(path);if(route(false)!==path)return;output.textContent=JSON.stringify(result,null,2);loaded=path;});
 write.onclick=()=>void run(async()=>{if(readOnly.has(action.value)||loaded!==route(false)||!confirm.checked)throw Error('Load and review the same scope, then confirm.');const input=JSON.parse(body.value);if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Operation JSON must be an object.');input.confirm=true;if(action.value==='economic reconciliation plan')input.attestNoCredit=true;if(action.value==='historical match accounting'||action.value==='historical salary accounting')input.attestNoPromotion=true;confirm.checked=false;loaded=null;output.textContent=JSON.stringify(await api(route(true),{method:'POST',body:JSON.stringify(input)}),null,2);});
 section.replaceChildren(el('h3',scope==='scrims'?'Scrim policy and review':'Shared competition accounting and room policy'),el('p','Advanced controls for explicitly reviewed policies and records. Read the current scope first, then supply the action-specific JSON with required revision, effective time and reason. No policy defaults or live credit activation. Economic reconciliation plans are non-authoritative; saving one does not change a ledger. Historical accounting uses optional selection JSON for salary cutoff and cap comparison; copy previewHash and retain the same selection to save. Room reports are not native provider verification and do not authorize joining; never submit passwords or join links. Access policy drafts and pick-ban dry runs are non-authoritative; they do not grant team control or install official maps. For team pick-ban, explicitly review and authorize approved rules and staff positions before opening; use operation lock with the completed exact map order to finalize. Interrupted-worker authorization is valid for ten minutes, requires actual stopped workers and an exact PG journal ID; use the local operations command, never a provider retry. Initial salary placement is a read-only preview: supply policy and staff-reviewed TM.IO evidence in Operation JSON, then Load current data. A candidate is not a salary assignment. FFA observation review is for development-only recorder evidence. Preview, copy previewHash and evidenceRevision as expectedRevision, then provide reason and attestIndependentReview/attestNoCredit before confirmation; it never grants credit. Season rating opening policy requires explicit approval of calibration and FFA settings. For a season rating seed, preview the evidence with expectedPolicyRevision, then copy evidenceSha256 into expectedEvidenceSha256 and candidate.rating into expectedRating before confirming; the server recomputes the result. Both writes are disabled by default. EOS settlement readiness shows outstanding source and commissioning blockers; no close, salary, or archive action is enabled. Existing Elo ledger is private to administrators.'),label('Operation',action),label('Season ID',season),label('Division',division),label('Player TMID number',player),label('Queue key',queue),label('Scrim kind',kind),label('Scrim / match ID',scrim),label('Calendar revision',calendar),label('Week key',week),label('Franchise key',franchise),label('As-of epoch seconds (cap assessment)',asOf),label('Access policy ID',policy),label('Policy revision / historical schedule version (optional for pick-ban)',revision),read,output,label('Operation JSON',body),label('Confirm reviewed operation',confirm),write,status);reset();
}
