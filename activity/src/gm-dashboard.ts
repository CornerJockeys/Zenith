import {mountTransactionsPanel} from './transactions-panel';
import {mountRosterActivity} from './roster-activity-panel';
import {mountTeamAvailability} from './availability';
import {mountTeamPracticeAvailability} from './practice-availability';
import type {ActivityApi} from './admin';
import {mountEligibilityPanel} from './eligibility-panel';
import {mountMatchesPanel} from './matches';

type Assignment={franchiseKey:string;position:string;temporary:boolean;endsAt:number|null;captainSeasonId?:string|null;captainDivision?:string|null};
type Context={rosterActivityEnabled?:boolean;availabilityEnabled?:boolean;serverScope:string;player:{membershipStatus:string}|null;franchiseStaff?:Assignment[];activeSeason:{seasonId:string;name:string}|null};
type Person={tmid:string;tmName:string};
type Franchise={franchiseKey:string;displayName:string;shortName:string;roster:(Person&{roleKey:string})[];staff:(Person&{position:string;temporary:boolean})[]};
type Fixture={matchId:string;roundKey:string;division:string|null;homeTeamKey:string;awayTeamKey:string;homeName:string;awayName:string;status:string;scheduledStartAt:number|null};
type League={activeSeason:{seasonId:string;name:string}|null;franchises:Franchise[];matches:Fixture[]};
type Tab='overview'|'eligibility'|'schedule'|'availability'|'roster'|'transactions';

const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const date=(n:number|null)=>n===null?'Not scheduled':new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(n*1000));
const pretty=(x:string)=>x.replaceAll('_',' ');

// The server only projects this caller's current assignments in the league.
// Never derive dashboard access from a display name, roster membership, or admin badge.
export function dashboardFranchises(context:Context,franchises:Franchise[]):Franchise[]{
 if(context.serverScope!=='league'||context.player?.membershipStatus!=='active')return [];
 const now=Math.floor(Date.now()/1000);
 const keys=new Set((context.franchiseStaff??[]).filter(a=>['gm','agm','captain'].includes(a.position)&&(a.endsAt===null||a.endsAt>now)).map(a=>a.franchiseKey));
 return franchises.filter(f=>keys.has(f.franchiseKey));
}
export function dashboardCanManageRoster(context:Context,franchiseKey:string,now=Math.floor(Date.now()/1000)):boolean{
 return context.rosterActivityEnabled===true&&context.serverScope==='league'&&context.player?.membershipStatus==='active'&&
  (context.franchiseStaff??[]).some(a=>a.franchiseKey===franchiseKey&&['gm','agm'].includes(a.position)&&(a.endsAt===null||a.endsAt>now));
}
function personList(title:string,rows:{name:string;detail:string;tmid:string}[]){
 const card=el('section');card.className='team-card';
 card.append(el('h3',title));
 if(!rows.length){card.append(el('p','No active assignments.'));return card;}
 const list=el('div');list.className='team-person-list';
 for(const row of rows){const item=el('div');item.className='team-person';const info=el('div');info.append(el('strong',row.name),el('span',row.tmid));item.append(info,el('span',row.detail));list.append(item);}
 card.append(list);return card;
}
function overview(host:HTMLElement,team:Franchise,league:League,labels:Record<string,string>){
 const fixtures=league.matches.filter(m=>[m.homeTeamKey,m.awayTeamKey].includes(team.franchiseKey)&&!['played','cancelled'].includes(m.status));
 const summary=el('div');summary.className='admin-grid';
 for(const [label,value] of [['Roster members',team.roster.length],['Open fixtures',fixtures.length],['Without a scheduled time',fixtures.filter(m=>m.scheduledStartAt===null).length]] as const){
  const card=el('article');card.className='admin-card';card.append(el('h4',label),el('p',String(value)));summary.append(card);
 }
 const people=el('div');people.className='team-grid';
 people.append(personList('Current roster',team.roster.map(p=>({name:p.tmName,tmid:p.tmid,detail:labels['roster.role.'+p.roleKey]??pretty(p.roleKey)}))),
 personList('Franchise staff',team.staff.map(p=>({name:p.tmName,tmid:p.tmid,detail:(labels['franchise.position.'+p.position]??p.position.toUpperCase())+(p.temporary?' · Temp':'')}))));
 const upcoming=el('section');upcoming.className='subsection';upcoming.append(el('h3','Upcoming fixtures'));
 const list=fixtures.slice().sort((a,b)=>(a.scheduledStartAt??Infinity)-(b.scheduledStartAt??Infinity)||a.roundKey.localeCompare(b.roundKey)||a.matchId.localeCompare(b.matchId)).slice(0,5);
 if(!list.length)upcoming.append(el('p','No open fixtures for this franchise.'));
 for(const match of list){
  const card=el('article');card.className='match-card';
  card.append(el('h4',match.homeName+' vs '+match.awayName),el('p',match.roundKey+(match.division?' · '+match.division:'')+' · '+pretty(match.status)),el('p',date(match.scheduledStartAt)));upcoming.append(card);
 }
 if(fixtures.length>5)upcoming.append(el('p','See Schedule for all fixtures.'));
 host.replaceChildren(summary,people,upcoming);
}

export function mountGmDashboard(panel:HTMLElement,api:ActivityApi,onChanged:()=>Promise<void>){
 const root=el('div');panel.replaceChildren(root);
 let selected='',tab:Tab='overview',sequence=0;
 const load=async()=>{
  const id=++sequence;root.replaceChildren(el('h2','GM Dashboard'),el('p','Checking franchise access…'));
  try{
   const context=await api<Context>('/api/activity/context');
   if(id!==sequence||!root.isConnected)return;
   if(context.serverScope!=='league'||context.player?.membershipStatus!=='active'||!(context.franchiseStaff??[]).length){
    root.replaceChildren(el('h2','GM Dashboard'),el('p','An active league franchise staff assignment is required.'));return;
   }
   const [league,config]=await Promise.all([api<League>('/api/activity/league'),api<{labels:Record<string,string>}>('/api/activity/config')]);
   if(id!==sequence||!root.isConnected)return;
   const franchises=dashboardFranchises(context,league.franchises);
   if(!franchises.length){root.replaceChildren(el('h2','GM Dashboard'),el('p','No active franchise is available for your assignments.'));return;}
   if(!franchises.some(f=>f.franchiseKey===selected))selected=franchises[0].franchiseKey;
   const select=el('select');for(const f of franchises){const option=el('option',f.displayName);option.value=f.franchiseKey;select.append(option);}select.value=selected;
   const teamLabel=el('label','Franchise ');teamLabel.append(select);
   const refresh=el('button','Refresh dashboard');refresh.type='button';refresh.className='action secondary';refresh.onclick=()=>void load();
   const identity=el('p');
   const header=el('div');header.className='section-heading';header.append(el('h2','GM Dashboard'),refresh);
   const navigation=el('nav');navigation.className='admin-tab-nav';navigation.setAttribute('aria-label','GM dashboard sections');
   const body=el('section');body.className='subsection';
   const actions:[Tab,string][]=[['overview','Overview'],['eligibility','Eligibility'],['schedule','Schedule']];
   actions.splice(1,0,['transactions','Transactions']);
   if(context.rosterActivityEnabled)actions.splice(1,0,['roster','Roster']);
   actions.splice(2,0,['availability','Availability']);
   const paint=()=>{
    const team=franchises.find(f=>f.franchiseKey===selected);if(!team)return;
    const roles=(context.franchiseStaff??[]).filter(a=>a.franchiseKey===selected).map(a=>(config.labels['franchise.position.'+a.position]??a.position.toUpperCase())+(a.position==='captain'?(a.captainDivision&&a.captainSeasonId?' · '+a.captainDivision+' ('+a.captainSeasonId+')':' · Unscoped'):'')+(a.temporary?' · Temp':''));
    identity.textContent=team.displayName+' · '+roles.join(', ')+(league.activeSeason?' · '+league.activeSeason.name:' · No active season');
    body.replaceChildren();
    const rosterAllowed=dashboardCanManageRoster(context,team.franchiseKey);
    if(tab==='roster'&&!rosterAllowed)tab='overview';
    const transactionsAllowed=(context.franchiseStaff??[]).some(a=>a.franchiseKey===team.franchiseKey&&['gm','agm'].includes(a.position)&&(a.endsAt===null||a.endsAt>Math.floor(Date.now()/1000)));
    if(tab==='transactions'&&!transactionsAllowed)tab='overview';
    for(const btn of navigation.querySelectorAll<HTMLButtonElement>('button')){const active=btn.dataset.tab===tab;if(btn.dataset.tab==='roster')btn.hidden=!rosterAllowed;if(btn.dataset.tab==='transactions')btn.hidden=!transactionsAllowed;btn.classList.toggle('resolve',active);btn.setAttribute('aria-pressed',String(active));}
    if(tab==='overview'){overview(body,team,league,config.labels);return;}
    if(tab==='availability'){
     const practice=el('section');practice.className='subsection';body.append(practice);
     mountTeamPracticeAvailability(practice,api,[team.franchiseKey]);
     if(context.availabilityEnabled&&league.activeSeason&&league.activeSeason.seasonId===context.activeSeason?.seasonId){
      const weekly=el('section');weekly.className='subsection';body.append(weekly);
      mountTeamAvailability(weekly,api,league.activeSeason.seasonId,team.franchiseKey);
     }
     return;
    }
    if(!league.activeSeason||league.activeSeason.seasonId!==context.activeSeason?.seasonId){body.append(el('p','Active season is unavailable or has changed. Refresh before managing fixtures.'));return;}
    // Give the existing async panels a disposable host; late responses cannot
    // replace the currently selected franchise or dashboard tab.
    const child=el('div');body.append(child);
    if(tab==='transactions')mountTransactionsPanel(child,api,league.activeSeason.seasonId,team.franchiseKey);
    else if(tab==='roster')mountRosterActivity(child,api,league.activeSeason.seasonId,team.franchiseKey);
    else if(tab==='eligibility')mountEligibilityPanel(child,api,league.activeSeason.seasonId,'team',team.franchiseKey);
    else mountMatchesPanel(child,api,league.activeSeason.seasonId,onChanged,team.franchiseKey,!!context.availabilityEnabled,(context.franchiseStaff??[]).some(a=>a.franchiseKey===team.franchiseKey&&a.position==='agm'));
   };
   for(const [key,label] of actions){const btn=el('button',label);btn.type='button';btn.className='mini-action';btn.dataset.tab=key;btn.onclick=()=>{tab=key;paint();};navigation.append(btn);}
   select.onchange=()=>{selected=select.value;paint();};
   root.replaceChildren(header,teamLabel,identity,navigation,body);paint();
  }catch(e){
   if(id!==sequence||!root.isConnected)return;
   const retry=el('button','Retry');retry.type='button';retry.className='action secondary';retry.onclick=()=>void load();
   root.replaceChildren(el('h2','GM Dashboard'),el('p','Could not load dashboard: '+(e instanceof Error?e.message:'Unavailable')),retry);
  }
 };
 void load();
}
