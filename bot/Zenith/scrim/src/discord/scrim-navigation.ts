import {formatScrimState,boundedScrimMessage} from './scrim-presentation.js';
import {randomUUID} from 'node:crypto';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,type ButtonInteraction,type ChatInputCommandInteraction} from 'discord.js';
import {renderScrimCardPng} from '../community-card/scrim-render.js';
import type {ScrimHistoryPage,ScrimPerformanceCard} from '../integrations/scrim-coordinator-client.js';

type HistoryTrail=(string|null)[];
export type ScrimView={kind:'history';history:HistoryTrail}|{kind:'card';sessionId:string;map:number|null;history:HistoryTrail};
export interface NavScope {guildId:string;messageId:string;playerId:string}
export interface NavTarget {label:string;view:ScrimView}
interface NavEntry {scope:NavScope;targets:NavTarget[];expiresAt:number}
const PREFIX='zenith-scrim:';
const TTL=300000;
const MAX=256;
const sameScope=(a:NavScope,b:NavScope)=>a.guildId===b.guildId&&a.messageId===b.messageId&&a.playerId===b.playerId;
export const isScrimNavigationId=(id:string)=>id.startsWith(PREFIX);
// Only short-lived routing state. No evidence, Discord actor ID or result is
// cached. A successful click consumes the previous view's entire control set.
export class ScrimNavigation{
 private readonly entries=new Map<string,NavEntry>();
 issue(scope:NavScope,targets:NavTarget[],expiresAt:number,now=Date.now()):string[]{
  if(!targets.length||targets.length>10||expiresAt<=now||expiresAt>now+TTL)return [];
  for(const [k,e] of this.entries)if(e.expiresAt<=now||sameScope(e.scope,scope))this.entries.delete(k);
  while(this.entries.size>=MAX){const oldest=this.entries.keys().next().value;if(oldest===undefined)break;this.entries.delete(oldest);}
  const token=randomUUID().replaceAll('-','');
  this.entries.set(token,{scope:{...scope},targets,expiresAt});
  return targets.map((_,i)=>PREFIX+token+':'+i);
 }
 take(id:string,scope:NavScope,now=Date.now()):{view:ScrimView;expiresAt:number}|null{
  const m=/^zenith-scrim:([a-f0-9]{32}):([0-9])$/.exec(id);if(!m)return null;
  const e=this.entries.get(m[1]);if(!e)return null;
  if(e.expiresAt<=now){this.entries.delete(m[1]);return null;}
  if(!sameScope(e.scope,scope)||!e.targets[Number(m[2])])return null;
  this.entries.delete(m[1]);return {view:e.targets[Number(m[2])].view,expiresAt:e.expiresAt};
 }
}
export function historyTargets(page:ScrimHistoryPage,history:HistoryTrail):NavTarget[]{
 const targets:NavTarget[]=page.sessions.map((s,i)=>({label:'View scrim '+(i+1),view:{kind:'card',sessionId:s.sessionId,map:null,history}}));
 if(history.length>1)targets.push({label:'Newer',view:{kind:'history',history:history.slice(0,-1)}});
 if(history.at(-1)!==null)targets.push({label:'Latest',view:{kind:'history',history:[null]}});
 if(page.nextCursor)targets.push({label:'Older',view:{kind:'history',history:[...history.slice(-19),page.nextCursor]}});
 return targets;
}
export function cardTargets(card:ScrimPerformanceCard,view:Extract<ScrimView,{kind:'card'}>):NavTarget[]{
 const out:NavTarget[]=[{label:'Back to history',view:{kind:'history',history:view.history}}];
 const count=card.performance?.maps.length??0;
 if(count){
  if(view.map!==null)out.push({label:'Overview',view:{...view,map:null}});
  if(view.map!==null&&view.map>1)out.push({label:'Previous map',view:{...view,map:view.map-1}});
  if(view.map===null||view.map<count)out.push({label:view.map===null?'Map 1':'Next map',view:{...view,map:view.map===null?1:view.map+1}});
 }
 return out;
}
function components(nav:ScrimNavigation,scope:NavScope,targets:NavTarget[],expiry:number){
 const ids=nav.issue(scope,targets,expiry);
 const rows:ActionRowBuilder<ButtonBuilder>[]=[];
 for(let i=0;i<ids.length;i+=5)rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...ids.slice(i,i+5).map((id,j)=>new ButtonBuilder().setCustomId(id).setLabel(targets[i+j].label).setStyle(ButtonStyle.Secondary))));
 return rows;
}
interface Reads{
 playerHistory:(playerId:string,discordId:string,cursor:string|null)=>Promise<ScrimHistoryPage>;
 playerCard:(scrimId:string,playerId:string,discordId:string)=>Promise<ScrimPerformanceCard>;
}
const time=(ms:number|null)=>ms===null?'Unavailable':Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
export async function showScrimView(interaction:ChatInputCommandInteraction|ButtonInteraction,deps:Reads,nav:ScrimNavigation,scope:NavScope,discordId:string,view:ScrimView,expiry=Date.now()+TTL):Promise<void>{
 let lines:string[],targets:NavTarget[],png:Buffer|null=null;
 if(view.kind==='history'){
  const page=await deps.playerHistory(scope.playerId,discordId,view.history.at(-1)??null);
  lines=['**Your recent scrims**',...page.sessions.map((r,i)=>(i+1)+'. <t:'+r.createdAt+':d> · '+r.queueKey+' · '+formatScrimState(r.status)+'\nScrim: `'+r.sessionId+'`\nEvidence: '+formatScrimState(r.evidenceState)+' · Review: '+formatScrimState(r.reviewState))];
  if(!page.sessions.length)lines.push('No registered scrims found on this page.');
  lines.push('Registration and evidence status do not establish played results or competitive credit. Controls expire after five minutes; /queue history starts again.');
  targets=historyTargets(page,view.history);
 }else{
  const v=await deps.playerCard(view.sessionId,scope.playerId,discordId);
  const actor=Number(scope.playerId.slice(2)),map=view.map;
  if(v.performance&&map!==null&&(map<1||map>v.performance.maps.length))throw Error('Map occurrence unavailable.');
  lines=['**Your scrim performance**','Scrim: '+v.sessionId,'Status: '+formatScrimState(v.state)];
  if(v.performance){
   const selected=map===null?null:v.performance.maps[map-1],totals=selected?.sidePoints??v.performance.sidePoints;
   lines.push(v.state==='development_observations'?'Development observations (not verified scoring)':'Reviewed candidate (not official)',(selected?'Map '+map+' — ':'')+'Team A individual awards: '+totals.A+' · Team B individual awards: '+totals.B);
   const own=(selected?.players??v.performance.players).find(p=>p.tmidNumber===actor);if(own)lines.push((selected?'Personal map score: ':'Personal scrim score: ')+own.points+' pts');
   const maps=map===null?v.performance.maps.slice(0,12):v.performance.maps.slice(map-1,map);
   for(const m of maps){const p=m.players.find(x=>x.tmidNumber===actor);if(p)lines.push('Map '+(m.mapIndex+1)+': '+p.points+' pts · Best reported time: '+time(p.bestTimeMs));}
   if(map===null&&v.performance.maps.length>maps.length)lines.push('Open a map card for additional detail.');
   if(v.state==='reviewed_candidate'){try{png=await renderScrimCardPng(v,actor,map);}catch{lines.push('Graphical card unavailable; text summary shown.');}}
  }else lines.push('Performance statistics not currently available.');
  lines.push('No official scoring or competitive credit confirmed.');
  targets=cardTargets(v,view);
 }
 const rows=components(nav,scope,targets,expiry);
 if(!rows.length&&targets.length)lines.push('Controls expired. Use /queue history or /queue card again.');
 await interaction.editReply({content:boundedScrimMessage(lines,'No official scoring or competitive credit confirmed.'),components:rows,attachments:[],...(png?{files:[{attachment:png,name:'zenith-scrim-'+(view.kind==='card'&&view.map!==null?'map-'+view.map:'overview')+'.png',description:'Reviewed scrim candidate, not official scoring.'}]}:{}),allowedMentions:{parse:[]}});
}
