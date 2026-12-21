import type {ActivityApi} from './admin';

type Row={tmidNumber:number;tmid:string;name:string;designation:'active'|'inactive'|'substitute'|'displaced';slotKey:string|null;action:'activate'|'deactivate'|null;canRequest:boolean;blockers:string[]};
type Roster={schema:string;seasonId:string;franchiseKey:string;asOf:number;generation:number;policyRevision:number|null;rosterRevision:number|null;activationEndsAt:number|null;blockers:string[];groups:{division:string;activeSlots:number|null;players:Row[]}[]};
type Selection={division:string;row:Row};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const messages:Record<string,string>={
 roster_activity_policy_unconfigured:'Roster movement has not been configured for this season.',
 roster_activity_context_changed:'The roster or policy has changed. Refresh before continuing.',
 roster_activity_lineup_locked:'A future match lineup is already locked. Contact League Operations.',
 roster_activity_cutoff_closed:'The reactivation deadline has passed.',
 roster_activity_salary_cap_unconfigured:'An enforced salary cap must be configured before reactivation.',
 roster_activity_slot_unavailable:'The original competitive slot is no longer vacant.',
 roster_activity_slot_history_changed:'The original slot has been used by another player.',
 roster_activity_eligibility_unconfirmed:'The player does not have current personal eligibility clearance.',
 roster_activity_registration_required:'The player needs active season registration.',
 roster_activity_authority_required:'An active GM or AGM assignment is required for this franchise.',
 roster_activity_scope_inactive:'The season or franchise is no longer active.',
 roster_activity_disabled:'Roster movement is disabled.',
 roster_activity_roster_unconfirmed:'The competitive roster has not been confirmed.',
 roster_activity_unavailable:'Roster management is temporarily unavailable.',
 roster_activity_request_conflict:'This confirmation has already been used for a different request.',
 salary_cap_snapshot_required:'The current weekly salary snapshot is missing.',
 salary_cap_salary_missing:'The weekly snapshot is missing a required player salary.',
 salary_cap_exceeded:'The move would exceed the salary cap.',
};
const describe=(code:string)=>messages[code]??'Roster action could not be confirmed. Refresh the roster before trying again.';
const date=(n:number)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(n*1000));

export function mountRosterActivity(host:HTMLElement,api:ActivityApi,seasonId:string,franchiseKey:string){
 const path='/api/activity/roster-activity?'+new URLSearchParams({seasonId,franchiseKey});
 let sequence=0;
 const load=async(message?:string)=>{
  const id=++sequence;
  host.replaceChildren(el('h3','Roster management'),el('p','Loading competitive roster…'));
  try{
   const data=await api<Roster>(path);
   if(id!==sequence||!host.isConnected)return;
   if(data.schema!=='zenith.roster-activity-dashboard.v1'||data.seasonId!==seasonId||data.franchiseKey!==franchiseKey)throw Error('roster_activity_context_changed');
   const heading=el('div');heading.className='section-heading';heading.append(el('h3','Roster management'));
   const refresh=el('button','Refresh roster');refresh.className='action secondary';refresh.type='button';refresh.onclick=()=>void load();heading.append(refresh);
   const status=el('p',message??'');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
   const detail=el('p',data.activationEndsAt===null?'Reactivation deadline not configured.':'Reactivation deadline: '+date(data.activationEndsAt)+' (local time)');
   const body=el('div');body.className='team-grid';
   const formHost=el('section');formHost.className='subsection';
   host.replaceChildren(heading,status,detail,body,formHost);
   for(const issue of data.blockers)host.insertBefore(el('p',describe(issue)),body);
   if(!data.groups.length)body.append(el('p','No competitive division roster has been confirmed for this franchise.'));
   let saving=false,submitted=false;
   const open=(selection:Selection)=>{
    if(saving||submitted||!selection.row.action||!selection.row.canRequest)return;
    const {row,division}=selection,action=row.action,verb=action==='activate'?'Reactivate':'Set inactive';
    const form=el('form');form.className='team-card';
    const title=el('h4',verb+': '+row.name+' ('+row.tmid+') · '+division);
    const reason=el('textarea');reason.maxLength=500;reason.required=true;reason.rows=3;
    const reasonLabel=el('label','Reason for the roster change');reasonLabel.append(reason);
    const confirm=el('input');confirm.type='checkbox';confirm.required=true;
    const confirmLabel=el('label');confirmLabel.append(confirm,document.createTextNode(action==='activate'?' I confirm the request to return this player to their original slot.':' I confirm this player will leave the active competitive roster but remain a franchise member.'));
    const submit=el('button',verb);submit.type='submit';submit.className='action';submit.disabled=true;
    const cancel=el('button','Cancel');cancel.type='button';cancel.className='action secondary';cancel.onclick=()=>{if(!saving)formHost.replaceChildren();};
    const update=()=>{submit.disabled=saving||!confirm.checked||!reason.value.trim();};
    reason.oninput=update;confirm.onchange=update;
    const feedback=el('p');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    const buttons=el('div');buttons.className='section-heading';buttons.append(submit,cancel);
    form.append(title,el('p','Eligibility, roster capacity and the current salary snapshot are checked by the server. A request is not an approval.'),reasonLabel,confirmLabel,buttons,feedback);
    formHost.replaceChildren(form);reason.focus();
    let payload:string|null=null;
    const send=async()=>{
     if(saving||payload===null)return;
     saving=true;submitted=true;submit.disabled=true;cancel.disabled=true;reason.disabled=true;confirm.disabled=true;refresh.disabled=true;
     feedback.textContent='Submitting roster change…';
     try{
      const result=await api<{transactionId:string;action:string;tmidNumber:number;rosterRevision:number}>(path,{method:'POST',body:payload});
      if(id!==sequence||!host.isConnected)return;
      const sent=JSON.parse(payload);
      if(result.transactionId!==sent.requestId||result.action!==action||result.tmidNumber!==row.tmidNumber||!Number.isSafeInteger(result.rosterRevision))throw Error('roster_activity_unavailable');
      saving=false;
      await load(row.name+(action==='activate'?' was reactivated.':' was moved to inactive.'));
     }catch(e){
      if(id!==sequence||!host.isConnected)return;
      saving=false;refresh.disabled=false;
      feedback.textContent=describe(e instanceof Error?e.message:'roster_activity_unavailable');
      // A response can be lost after a successful commit. Keep the exact request
      // for an idempotent retry, or refresh rather than creating a second move.
      submit.textContent='Retry same request';submit.disabled=false;
      cancel.textContent='Refresh roster';cancel.disabled=false;cancel.onclick=()=>void load();
     }
    };
    form.onsubmit=e=>{
     e.preventDefault();if(saving)return;
     if(payload===null){
      if(!confirm.checked||!reason.value.trim()||data.policyRevision===null||data.rosterRevision===null)return;
      payload=JSON.stringify({division,requestId:crypto.randomUUID(),action,tmidNumber:row.tmidNumber,confirm:true,expectedPolicyRevision:data.policyRevision,expectedRosterRevision:data.rosterRevision,expectedGeneration:data.generation,reason:reason.value.trim()});
     }
     void send();
    };
   };
   for(const group of data.groups){
    const card=el('section');card.className='team-card';
    card.append(el('h4',group.division),el('p',group.players.filter(p=>p.designation==='active').length+' active / '+(group.activeSlots??'Unknown')+' slots'));
    for(const [designation,label] of [['active','Active'],['inactive','Inactive'],['substitute','Substitutes'],['displaced','Displaced']] as const){
     const rows=group.players.filter(p=>p.designation===designation);
     if(!rows.length&&designation!=='active'&&designation!=='inactive')continue;
     card.append(el('h5',label));
     if(!rows.length){card.append(el('p','None'));continue;}
     const list=el('div');list.className='team-person-list';
     for(const row of rows){
      const item=el('div');item.className='team-person';
      const info=el('div');info.append(el('strong',row.name),el('span',row.tmid+(row.slotKey?' · Slot '+row.slotKey:'')));
      for(const issue of row.blockers.filter(x=>!data.blockers.includes(x)))info.append(el('span',describe(issue)));
      item.append(info);
      if(row.action){
       const btn=el('button',row.action==='activate'?'Reactivate':'Set inactive');btn.type='button';btn.className='mini-action';btn.disabled=!row.canRequest;
       btn.onclick=()=>open({division:group.division,row});item.append(btn);
      }
      list.append(item);
     }
     card.append(list);
    }
    body.append(card);
   }
  }catch(e){
   if(id!==sequence||!host.isConnected)return;
   const retry=el('button','Retry');retry.className='action secondary';retry.type='button';retry.onclick=()=>void load();
   host.replaceChildren(el('h3','Roster management'),el('p',describe(e instanceof Error?e.message:'roster_activity_unavailable')),retry);
  }
 };
 void load();
}
