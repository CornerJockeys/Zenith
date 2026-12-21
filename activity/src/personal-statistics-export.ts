import type {ActivityApi} from './admin';
type Scalar=string|number|boolean|null;
type Export={schema:string;tmidNumber:number;seasonId:string;kind:'match'|'scrim';division?:string;stage?:string;policy?:string;asOf:number;coverage:{scope:string;sourceCoverageComplete:boolean;seasonCoverageComplete:boolean;validatedPerformance:boolean;competitiveCreditAllowed?:boolean;reviewedSessions?:number};rows:Record<string,Scalar>[]};
type Catalog={schema:string;tmidNumber:number;seasons:{seasonId:string;name:string;status:string}[];seasonId:string|null;divisions:string[];stages:string[]};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const fields={match:['matchId','roundKey','scheduledStartAt','teamKey','mapIndex','mapUid','roundIndex','sourceStatus','reportedFinished','reportedDnf','reportedPoints','reportedRespawns'],scrim:['scrimId','queueKey','closedAt','reportedPoints','finishes','dnfs','maps','outcome']};
const cell=(v:Scalar|undefined)=>{if(v==null)return '""';let s=String(v);if(typeof v==='string'&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
export function personalStatisticsCsv(e:Export){
 const meta:Record<string,Scalar|undefined>={schema:e.schema,tmidNumber:e.tmidNumber,seasonId:e.seasonId,kind:e.kind,division:e.division,stage:e.stage,policy:e.policy,asOf:e.asOf,scope:e.coverage.scope,sourceCoverageComplete:e.coverage.sourceCoverageComplete,seasonCoverageComplete:e.coverage.seasonCoverageComplete,validatedPerformance:e.coverage.validatedPerformance,competitiveCreditAllowed:e.coverage.competitiveCreditAllowed,reviewedSessions:e.coverage.reviewedSessions};
 const cols=fields[e.kind],prefix=Object.values(meta),header=['recordType',...Object.keys(meta),...cols];
 // A coverage row is always included, even with no observations, so empty
 // files cannot be confused with fully covered seasons or zero performance.
 return [header.map(cell).join(','),['coverage',...prefix,...cols.map(()=>null)].map(cell).join(','),...e.rows.map(r=>['observation',...prefix,...cols.map(k=>r[k])].map(cell).join(','))].join('\r\n')+'\r\n';
}
function download(e:Export,format:'csv'|'json'){
 const body=format==='csv'?personalStatisticsCsv(e):JSON.stringify(e,null,2)+'\n';
 const url=URL.createObjectURL(new Blob([body],{type:format==='csv'?'text/csv;charset=utf-8':'application/json'})),a=el('a');
 a.href=url;a.download=['zenith','TM'+e.tmidNumber,e.seasonId,e.kind,e.division,e.stage,e.policy].filter(Boolean).join('-')+'.'+format;
 document.body.append(a);try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
const errors:Record<string,string>={personal_export_source_unavailable:'Statistics are not ready for this selection. Ask League Operations to refresh the reviewed statistics.',personal_export_source_changed:'The source changed while preparing the export. Please retry.',personal_export_too_large:'This selection exceeds the export limit. Choose a narrower match division or stage, or contact League Operations.',personal_export_access_required:'Your active Zenith membership could not be confirmed.',personal_export_scope_unavailable:'That season or division is no longer available.'};
export function mountPersonalStatisticsExport(host:HTMLElement,api:ActivityApi){
 const view=el('div');host.replaceChildren(view);
 const heading=el('h3','Download my statistics'),status=el('p','Loading seasons…');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const controls=el('div');controls.className='section-heading';
 const season=el('select'),kind=el('select'),division=el('select'),stage=el('select'),policy=el('select');
 function label(name:string,select:HTMLSelectElement){const l=el('label',name+' ');l.append(select);return l;}
 function options(select:HTMLSelectElement,rows:{value:string;label:string}[]){select.replaceChildren();for(const row of rows){const o=el('option',row.label);o.value=row.value;select.append(o);}}
 options(kind,[{value:'match',label:'Match rounds'},{value:'scrim',label:'Reviewed scrims'}]);options(policy,[{value:'competitive',label:'Competitive'},{value:'casual',label:'Casual'}]);
 const dl=label('Division',division),sl=label('Stage',stage),pl=label('Policy',policy);
 const prepare=el('button','Prepare export');prepare.type='button';prepare.className='action';prepare.disabled=true;
 const result=el('div');const note=el('p','Exports only your published match-round observations or reviewed scrim-session observations. Missing, unreviewed, and results outside the current statistics sources are not included.');
 controls.append(label('Season',season),label('Data',kind),dl,sl,pl,prepare);
 view.append(heading,note,status,controls,result);
 let seq=0,tmid:number|null=null,busy=true;
 function update(){const match=kind.value==='match';dl.hidden=!match;sl.hidden=!match;pl.hidden=match;for(const s of [season,kind,division,stage,policy])s.disabled=busy;prepare.disabled=busy||!season.value||match&&(!division.value||!stage.value);}
 function reset(){result.replaceChildren();status.textContent='Choose the scope and prepare your export.';update();}
 async function catalog(selected?:string){
  const id=++seq;busy=true;result.replaceChildren();status.textContent='Loading seasons and divisions…';update();
  try{
   const q=new URLSearchParams({kind:'catalog'});if(selected)q.set('seasonId',selected);
   const c=await api<Catalog>('/api/activity/my-statistics-export?'+q);
   if(!view.isConnected||id!==seq)return;
   if(c.schema!=='zenith.statistics-catalog.v1'||!Number.isSafeInteger(c.tmidNumber)||c.tmidNumber<1||selected&&c.seasonId!==selected)throw Error();
   tmid=c.tmidNumber;options(season,c.seasons.map(s=>({value:s.seasonId,label:s.name+' ('+s.status+')'+(s.name===s.seasonId?'':' · ID: '+s.seasonId)})));if(c.seasonId)season.value=c.seasonId;
   options(division,c.divisions.map(d=>({value:d,label:d})));options(stage,c.stages.map(s=>({value:s,label:s})));
   busy=false;reset();if(!c.seasonId)status.textContent='No visible seasons are available.';
  }catch{
   if(!view.isConnected||id!==seq)return;busy=false;tmid=null;options(season,[]);update();status.textContent='Could not load export options.';
   const retry=el('button','Retry');retry.type='button';retry.className='action secondary';retry.onclick=()=>void catalog(selected);result.replaceChildren(retry);
  }
 }
 season.onchange=()=>void catalog(season.value);for(const s of [kind,division,stage,policy])s.onchange=reset;
 prepare.onclick=async()=>{
  if(busy||tmid===null)return;const id=++seq;
  const params=new URLSearchParams({kind:kind.value,seasonId:season.value,...(kind.value==='match'?{division:division.value,stage:stage.value}:{policy:policy.value})});
  busy=true;result.replaceChildren();status.textContent='Preparing your statistics…';update();
  try{
   const e=await api<Export>('/api/activity/my-statistics-export?'+params);
   if(!view.isConnected||id!==seq)return;
   if(e.schema!=='zenith.personal-statistics-export.v1'||e.tmidNumber!==tmid||e.seasonId!==params.get('seasonId')||e.kind!==params.get('kind')||e.kind==='match'&&(e.division!==params.get('division')||e.stage!==params.get('stage'))||e.kind==='scrim'&&e.policy!==params.get('policy')||!Array.isArray(e.rows)||e.coverage.seasonCoverageComplete!==false)throw Error();
   status.textContent=e.rows.length+' observations · '+(e.coverage.sourceCoverageComplete?'Current source coverage complete':'Partial source coverage')+' · '+new Date(e.asOf*1000).toLocaleString()+'. Not a complete season guarantee.';
   for(const format of ['csv','json'] as const){const b=el('button','Download '+format.toUpperCase());b.type='button';b.className='action secondary';b.onclick=()=>{try{download(e,format);}catch{status.textContent='Download could not be started. Try again.';}};result.append(b);}
  }catch(e){if(view.isConnected&&id===seq)status.textContent=errors[e instanceof Error?e.message:'']??'Unable to prepare your statistics. Try again.';}
  finally{if(view.isConnected&&id===seq){busy=false;update();}}
 };
 void catalog();
}
