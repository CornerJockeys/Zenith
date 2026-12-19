import type {ActivityApi} from './admin';
type Status={schema:string;asOf:number;queuesEnabled:boolean;truncated:boolean;queues:{queueKey:string;joinedAt:number}[];sessions:{id:string;queueKey:string;status:string;checkedIn:boolean;readyCount:number;participantCount:number}[];joinAuthorized:false;competitiveCreditConfirmed:false};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
export function mountLiveScrimStatus(section:HTMLElement,api:ActivityApi){
 const status=el('p'),content=el('div'),button=el('button','Load current status');button.type='button';button.className='action secondary';status.setAttribute('role','status');
 section.replaceChildren(el('h3','Current scrim status'),el('p','Live coordinator snapshot. Queue and check-in actions remain in Discord.'),button,status,content);
 let seq=0;
 button.onclick=async()=>{
  const id=++seq;button.disabled=true;content.replaceChildren();status.textContent='Loading…';
  try{
   const v=await api<Status>('/api/activity/scrims/live');if(id!==seq||!section.isConnected)return;
   if(v.schema!=='zenith.activity-live-scrim-status.v1'||v.joinAuthorized!==false||v.competitiveCreditConfirmed!==false)throw Error();
   status.textContent='Snapshot: '+new Date(v.asOf*1000).toLocaleString();
   if(!v.queuesEnabled)content.append(el('p','Queue actions currently disabled.'));
   if(v.truncated)content.append(el('p','More entries exist; status is incomplete.'));
   if(!v.queues.length&&!v.sessions.length)content.append(el('p','No current queue entry or session found for your linked identity.'));
   for(const q of v.queues)content.append(el('p','Queued: '+q.queueKey+' · '+new Date(q.joinedAt*1000).toLocaleString()));
   for(const s of v.sessions){const row=el('article');row.className='team-card';row.append(el('h4',s.queueKey+' · '+s.id),el('p',s.status==='active'?'Coordinator active':s.status==='submitted'?'Submitted (not a verified result)':s.status==='checkin'?'Check-in':'Forming'));
    if(s.status==='checkin')row.append(el('p','Your check-in: '+(s.checkedIn?'Confirmed':'Pending')+' · '+s.readyCount+'/'+s.participantCount+' checked in'+(s.readyCount===s.participantCount?' · Activation not yet confirmed':'')));content.append(row);}
   if(v.sessions.length>1)content.append(el('p','Multiple current sessions recorded; none selected automatically.'));
   content.append(el('p','Not room readiness, recording acceptance or competitive credit. Refresh to check for changes.'));
  }catch{if(id===seq&&section.isConnected){content.replaceChildren();status.textContent='Live coordinator status unavailable. Use /queue status in Discord. This does not mean your queue is empty.';}}
  finally{if(id===seq&&section.isConnected){button.disabled=false;button.textContent='Refresh current status';}}
 };
}
