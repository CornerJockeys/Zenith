import type {ActivityApi} from './admin';
type Profile={schema:string;seasonId:string;seasonStatus:string;tmidNumber:number;displayName:string;asOf:number;
 opening:null|{rating:number;salary:number;recordedAt:number};salary:null|{value:number;effectiveAt:number};
 scrimRating:{status:string;entry:null|{rating:number;scrimsPlayed:number;provisional:boolean;effectiveAt:number}};
 matchRating:{status:string};seasonFinalization:{status:string}};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const date=(v:number)=>new Date(v*1000).toLocaleString();
const cell=(value:string|number|boolean|null)=>{
 if(value===null)return '""';
 let text=String(value);
 if(typeof value==='string'&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text))text="'"+text;
 return '"'+text.replace(/"/g,'""')+'"';
};
// One explicit public DTO, not a database dump. Unknown values stay blank.
export function playerSeasonProfileCsv(p:Profile){
 const fields:Record<string,string|number|boolean|null>={schema:p.schema,seasonId:p.seasonId,seasonStatus:p.seasonStatus,tmidNumber:p.tmidNumber,displayName:p.displayName,asOf:p.asOf,
 openingRating:p.opening?.rating??null,openingSalary:p.opening?.salary??null,openingAt:p.opening?.recordedAt??null,
 publishedSalary:p.salary?.value??null,salaryEffectiveAt:p.salary?.effectiveAt??null,
 scrimRatingStatus:p.scrimRating.status,scrimRating:p.scrimRating.entry?.rating??null,ratedScrims:p.scrimRating.entry?.scrimsPlayed??null,provisional:p.scrimRating.entry?.provisional??null,ratingEffectiveAt:p.scrimRating.entry?.effectiveAt??null,
 matchRatingStatus:p.matchRating.status,seasonFinalizationStatus:p.seasonFinalization.status};
 return Object.keys(fields).map(cell).join(',')+'\r\n'+Object.values(fields).map(cell).join(',')+'\r\n';
}
function download(p:Profile,format:'csv'|'json'){
 const blob=new Blob([format==='csv'?playerSeasonProfileCsv(p):JSON.stringify(p,null,2)+'\n'],{type:format==='csv'?'text/csv;charset=utf-8':'application/json'});
 const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='zenith-TM'+p.tmidNumber+'-'+p.seasonId+'-profile.'+format;
 document.body.append(a);try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
export function mountPlayerSeasonProfile(host:HTMLElement,api:ActivityApi,seasonId:string,tmidNumber?:number){
 const view=el('div');host.replaceChildren(view);
 const heading=el('h3','Season rating and salary'),status=el('p','Loading season profile…');status.setAttribute('role','status');
 view.append(heading,status);
 const load=async()=>{
  status.textContent='Loading season profile…';
  try{
   const params=new URLSearchParams({seasonId});if(tmidNumber!==undefined)params.set('tmid',String(tmidNumber));
   const p=await api<Profile>('/api/activity/player-season-profile?'+params);
   if(!view.isConnected)return;
   if(p.schema!=='zenith.player-season-profile.v1'||p.seasonId!==seasonId||!Number.isSafeInteger(p.tmidNumber)||p.tmidNumber<1||tmidNumber!==undefined&&p.tmidNumber!==tmidNumber)throw Error();
   const e=p.scrimRating.entry,grid=el('dl');grid.className='summary-grid';
   const entries=[['Opening Elo',p.opening?String(p.opening.rating):'Unassigned'],['Opening salary',p.opening?String(p.opening.salary):'Unassigned'],['Published salary',p.salary?String(p.salary.value):'Unassigned'],['Scrim Elo',e?String(e.rating)+(e.provisional?' (provisional)':''):p.scrimRating.status==='stale_history'?'Under review':'Unassigned'],['Rated scrims',e?String(e.scrimsPlayed):'—'],['Match Elo','Not commissioned'],['Closing placement','Not commissioned']];
   for(const [label,value] of entries){const item=el('div');item.append(el('dt',label),el('dd',value));grid.append(item);}
   status.textContent='Season '+p.seasonId+' · As of '+date(p.asOf);
   view.replaceChildren(heading,status,grid,el('p','Published salary is distinct from current scrim Elo. Opening and rated results do not establish eligibility.'));
   if(tmidNumber===undefined){
    const actions=el('div');actions.className='section-heading';
    for(const format of ['csv','json'] as const){const b=el('button','Download profile '+format.toUpperCase());b.type='button';b.className='action secondary';b.onclick=()=>{try{download(p,format);}catch{status.textContent='Download could not be started. Try again.';}};actions.append(b);}
    view.append(actions,el('p','Downloads this season profile summary, not full match or scrim history.'));
   }
  }catch{
   if(!view.isConnected)return;status.textContent='Season profile unavailable.';
   const retry=el('button','Retry');retry.type='button';retry.className='action secondary';retry.onclick=()=>{retry.remove();void load();};view.replaceChildren(heading,status,retry);
  }
 };
 void load();
}
