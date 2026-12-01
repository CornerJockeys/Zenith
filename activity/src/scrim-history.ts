import type {ActivityApi} from './admin';
type Session={sessionId:string;seasonId:string;queueKey:string;status:string;createdAt:number;evidenceState:string;reviewState:string;competitiveCreditConfirmed:false};
type Page={schema:string;hasMore:boolean;nextCursor:string|null;sessions:Session[]};
type Player={tmidNumber:number;side:string;points:number;finishes:number;dnfs:number};
type MapPlayer=Player&{bestTimeMs:number|null;timingSamples:number};
type Score={A:number;B:number};
type Performance={sidePoints:Score;players:(Player&{displayName:string})[];maps:{mapIndex:number;mapLabel:string;sidePoints:Score;players:MapPlayer[]}[]};
type Card={schema:string;sessionId:string;state:string;evidenceRevision:number;reviewRevision:number|null;scoringVerified:false;competitiveCreditConfirmed:false;performance:Performance|null};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const label=(s:string)=>s.replaceAll('_',' ');
const time=(ms:number|null)=>ms===null?'Unavailable':Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
const date=(seconds:number)=>new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium'}).format(seconds*1000);
const button=(text:string,fn:()=>void)=>{const b=el('button',text);b.type='button';b.className='action secondary';b.onclick=fn;return b;};
const table=(headers:string[],rows:{cells:string[];own:boolean}[])=>{
 const t=el('table'),head=el('thead'),tr=el('tr'),body=el('tbody');
 for(const h of headers){const th=el('th',h);th.scope='col';tr.append(th);}head.append(tr);
 for(const r of rows){const row=el('tr');if(r.own)row.className='scrim-own-row';for(const value of r.cells)row.append(el('td',value));body.append(row);}t.append(head,body);const wrap=el('div');wrap.style.overflowX='auto';wrap.append(t);return wrap;
};
export function mountScrimHistory(section:HTMLElement,api:ActivityApi,tmid:string){
 const status=el('p'),content=el('div'),controls=el('div');
 status.setAttribute('role','status');controls.className='actions';
 section.replaceChildren(el('h3','Recent scrims'),el('p','Registered sessions, newest first across seasons. Reviewed candidate performance is not official scoring or competitive credit.'),status,controls,content);
 const actor=Number(tmid.replace(/^TM/,''));
 let seq=0,trail:(string|null)[]=[null];
 const begin=()=>{const id=++seq;status.textContent='Loading…';content.replaceChildren();controls.replaceChildren();return id;};
 const current=(id:number)=>id===seq&&section.isConnected;
 const failed=(id:number)=>{if(!current(id))return;status.textContent='Scrim data unavailable or expired. Refresh recent scrims to try again.';content.replaceChildren();controls.replaceChildren(button('Latest scrims',()=>void load([null])));};
 const showCard=async(sessionId:string,map:number|null)=>{
  const id=begin();
  try{
   const v=await api<Card>('/api/activity/scrims/'+encodeURIComponent(sessionId)+'/card');
   if(!current(id))return;
   if(v.schema!=='zenith.scrim-performance-card.v1'||v.sessionId!==sessionId||v.scoringVerified!==false||v.competitiveCreditConfirmed!==false)throw Error();
   status.textContent='Updated · '+label(v.state);
   controls.append(button('Back to history',()=>void load(trail)),button('Refresh card',()=>void showCard(sessionId,map)));
   content.append(el('h4','Scrim '+sessionId),el('p','Evidence revision '+v.evidenceRevision+' · Review revision '+(v.reviewRevision??'Unavailable')));
   const p=v.performance;
   if(!p){content.append(el('p','Performance statistics are not currently available.'));return;}
   if(v.state!=='reviewed_candidate'||!p.players.some(r=>r.tmidNumber===actor))throw Error();
   const selected=map===null?null:p.maps[map];if(map!==null&&!selected)throw Error();
   const score=selected?.sidePoints??p.sidePoints;
   content.append(el('h4',selected?'Map '+(selected.mapIndex+1)+' · '+selected.mapLabel:'Scrim overview'),el('p','Team A '+score.A+' – '+score.B+' Team B'));
   const names=new Map(p.players.map(r=>[r.tmidNumber,r.displayName]));
   const players=selected?.players??p.players;
   for(const side of ['A','B']){
    content.append(el('h5','Team '+side));
    const rows=players.filter(r=>r.side===side).sort((a,b)=>b.points-a.points||a.tmidNumber-b.tmidNumber).map(r=>({own:r.tmidNumber===actor,cells:[(names.get(r.tmidNumber)??'TM'+r.tmidNumber)+(r.tmidNumber===actor?' (you)':''),String(r.points),String(r.finishes),String(r.dnfs),...(selected?[time((r as MapPlayer).bestTimeMs),String((r as MapPlayer).timingSamples)+'/'+r.finishes]:[])]}));
    content.append(table(selected?['Driver','Points','Finishes','DNFs','Best reported time','Timed / finishes']:['Driver','Points','Finishes','DNFs'],rows));
   }
   if(selected){controls.append(button('Overview',()=>void showCard(sessionId,null)));if(map!>0)controls.append(button('Previous map',()=>void showCard(sessionId,map!-1)));if(map!+1<p.maps.length)controls.append(button('Next map',()=>void showCard(sessionId,map!+1)));content.append(el('p','Best time is the minimum known reported finish time; missing timing is not zero.'));}
   else for(const m of p.maps)content.append(button('Map '+(m.mapIndex+1)+' · '+m.mapLabel+' · '+m.sidePoints.A+'–'+m.sidePoints.B,()=>void showCard(sessionId,m.mapIndex)));
   content.append(el('p','Reviewed candidate only. No official scoring or competitive credit confirmed.'));
  }catch{failed(id);}
 };
 const load=async(next:(string|null)[])=>{
  const id=begin();
  try{
   const cursor=next.at(-1)??null;
   const page=await api<Page>('/api/activity/scrims/history',cursor?{headers:{'X-Zenith-History-Cursor':cursor}}:{});
   if(!current(id))return;
   if(page.schema!=='zenith.scrim-history.v1'||!Array.isArray(page.sessions)||page.sessions.length>3||page.sessions.some(r=>r.competitiveCreditConfirmed!==false))throw Error();
   trail=next;status.textContent='Updated.';
   controls.append(button('Latest',()=>void load([null])));
   if(trail.length>1)controls.append(button('Newer',()=>void load(trail.slice(0,-1))));
   if(page.hasMore&&page.nextCursor){const c=page.nextCursor;controls.append(button('Older',()=>void load([...trail.slice(-19),c])));}
   if(!page.sessions.length)content.append(el('p','No registered scrims found.'));
   for(const r of page.sessions){const row=el('article');row.className='team-card';row.append(el('h4',date(r.createdAt)+' · '+r.queueKey),el('p','Season '+r.seasonId+' · '+label(r.status)),el('p','Evidence: '+label(r.evidenceState)+' · Review: '+label(r.reviewState)),button('View scrim',()=>void showCard(r.sessionId,null)));content.append(row);}
   content.append(el('p','History reflects registration, not proof of a played or credited result. Pagination may expire; use Latest to refresh.'));
  }catch{failed(id);}
 };
 controls.append(button('Load recent scrims',()=>void load([null])));
}
