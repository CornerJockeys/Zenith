import type {ActivityApi} from './admin';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
type Candidate={status:string;reviewStatus:string;pendingScrims:number;activePoints:number|null;qualifyingScrims:number|null;requiredPoints:number|null;pointsNeeded:number|null;eligibleThrough:string|null;daysRemaining:number|null;warning:boolean;nextExpiration:{expiresDate:string;points:number}|null};
type Player={name:string;designation:string;classification:string;eligible:boolean|null;competitiveClearance:boolean|null;eligibleThrough:string|null;daysRemaining:number|null;warning:boolean;salary:number|null;candidate:Candidate|null};
type Data={status:string;divisions:string[];decision?:{officialSource:string|null;previewStatus:string};groups:{franchiseKey:string;players:Player[]}[]};
const value=(x:unknown)=>x===null||x===undefined?'Unknown':String(x);
const yesNo=(x:boolean|null)=>x===true?'Yes':x===false?'No':'Unknown';
const line=(list:HTMLElement,label:string,v:unknown)=>{const d=el('div');d.append(el('dt',label),el('dd',value(v)));list.append(d);};
export function mountEligibilityPanel(section:HTMLElement,api:ActivityApi,seasonId:string,scope:'player'|'team',franchiseKey?:string){
 const select=el('select'),refresh=el('button','Refresh'),status=el('p'),results=el('div'),label=el('label','Division ');
 label.append(select);refresh.type='button';refresh.className='action secondary';status.setAttribute('role','status');
 section.replaceChildren(el('h3',scope==='player'?'Eligibility and salary':'Roster eligibility and salary'),el('p','Reviewed eligibility remains official. Scrim points are a personal, uncommissioned preview and do not authorize matches. Dates are Eastern time.'),label,refresh,status,results);
 let sequence=0;
 const request=(division?:string)=>api<Data>('/api/activity/competition/controls/eligibility-panel?'+new URLSearchParams({seasonId,scope,...(division?{division}:{})}));
 const render=(data:Data)=>{
  results.replaceChildren();
  const groups=franchiseKey?data.groups.filter(g=>g.franchiseKey===franchiseKey):data.groups;
  if(!groups.length){results.append(el('p',data.status==='roster_unconfirmed'?'Roster context is not confirmed.':'No roster entries are visible in this division.'));return;}
  for(const group of groups){
   const card=el('section');card.className='subsection';card.append(el('h4',group.franchiseKey));
   for(const player of group.players){
    const article=el('article');article.className='team-card';article.append(el('h4',player.name),el('p',player.designation+' · '+player.classification));
    const official=el('dl');official.className='summary-grid';
    line(official,'Reviewed eligible',yesNo(player.eligible));line(official,'Competitive clearance',yesNo(player.competitiveClearance));line(official,'Reviewed eligible through',player.eligibleThrough);line(official,'Reviewed days remaining',player.daysRemaining);line(official,'Current assigned salary (not weekly cap)',player.salary);
    article.append(official);
    if(player.warning)article.append(el('p','Reviewed eligibility expires in fewer than seven days.'));
    const c=player.candidate;
    if(c){
     article.append(el('h5','Scrim points — preview only'));
     const preview=el('dl');preview.className='summary-grid';
     line(preview,'Qualifying scrims in window',c.qualifyingScrims);line(preview,'Active points',c.activePoints);line(preview,'Required points',c.requiredPoints);line(preview,'Additional points needed',c.pointsNeeded);line(preview,'Projected eligible through',c.eligibleThrough);line(preview,'Projected days remaining',c.daysRemaining);line(preview,'Pending scrim reviews',c.pendingScrims);line(preview,'Next point expiry',c.nextExpiration?c.nextExpiration.expiresDate+' (−'+c.nextExpiration.points+' points)':null);
     article.append(preview,el('p',c.reviewStatus.replaceAll('_',' ')));
     if(c.warning)article.append(el('p','Projected eligibility drops below threshold in fewer than seven days.'));
     article.append(el('p','Number of scrims required is not determined: future scrims may award different points.'));
    }else article.append(el('p',data.decision?.previewStatus==='unconfigured'?'Scrim preview is not configured.':'Scrim preview is unavailable.'));
    card.append(article);
   }results.append(card);
  }
 };
 const load=async(initial=false)=>{
  const id=++sequence;refresh.disabled=true;select.disabled=true;status.textContent='Loading…';results.replaceChildren();
  try{
   if(initial){
    const data=await request();if(id!==sequence)return;
    select.replaceChildren(...data.divisions.map(d=>{const o=el('option',d);o.value=d;return o;}));
    if(!data.divisions.length){status.textContent='No configured skill divisions.';return;}
   }
   if(!select.value){status.textContent='Select a division.';return;}
   const data=await request(select.value);if(id!==sequence)return;render(data);status.textContent='Updated.';
  }catch(e){if(id===sequence)status.textContent=e instanceof Error?e.message:'Eligibility unavailable.';}
  finally{if(id===sequence){refresh.disabled=false;select.disabled=false;}}
 };
 refresh.onclick=()=>void load(!select.options.length);select.onchange=()=>void load();void load(true);
}
