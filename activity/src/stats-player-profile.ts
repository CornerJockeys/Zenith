import {mountPlayerSeasonProfile} from './player-season-profile';
import {mountScrimStatistics} from "./scrim-statistics";
type Api=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Scope={seasonId:string;division:string;stage:string};
type Row=Record<string,string|number|boolean|null>;
type Profile={schema:string;status:string;tmidNumber:number;displayName:string;seasonId:string;division:string;stage:string;asOf?:number;data:null|{sourceCoverageComplete:boolean;summary:Row|null;franchises:Row[];maps:Row[];history:Row[];nextCursor:string|null}};
type Column={field:string;label:string;format?:(v:Row[string])=>string};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const show=(v:Row[string])=>v==null?"—":String(v);
const ratio=(v:Row[string])=>typeof v==="number"?(v*100).toFixed(1)+"%":"—";
const average=(v:Row[string])=>typeof v==="number"?v.toFixed(2):"—";
const date=(v:Row[string])=>typeof v==="number"?new Date(v*1000).toLocaleDateString():"—";
const performance:Column[]=[{field:"matchesObserved",label:"Matches"},{field:"mapOccurrencesObserved",label:"Maps"},{field:"scoringRoundsObserved",label:"Rounds"},{field:"reportedPoints",label:"Points"},{field:"reportedPointsPerAppearance",label:"Pts/appearance",format:average},{field:"reportedFinishes",label:"Finishes"},{field:"reportedDnfs",label:"DNFs"},{field:"reportedFinishFraction",label:"Finish %",format:ratio},{field:"reportedRespawns",label:"Respawns"}];
const historyColumns:Column[]=[{field:"roundKey",label:"Round"},{field:"scheduledStartAt",label:"Scheduled date",format:date},{field:"homeName",label:"Home"},{field:"awayName",label:"Away"},{field:"result",label:"Result"},{field:"reportedPoints",label:"Points"},{field:"mapOccurrencesObserved",label:"Maps"},{field:"scoringRoundsObserved",label:"Rounds"},{field:"reportedFinishFraction",label:"Finish %",format:ratio},{field:"reportedRespawns",label:"Respawns"},{field:"coverageComplete",label:"Coverage",format:v=>v===true?"Complete":"Partial"}];
function table(section:HTMLElement,rows:Row[],columns:Column[]){
 if(!rows.length){section.append(el("p","No recorded performance for this selection."));return;}
 const scroll=el("div"),t=el("table"),head=el("thead"),header=el("tr");scroll.className="stats-table-scroll";t.className="stats-table";
 for(const c of columns){const th=el("th",c.label);th.scope="col";header.append(th);}head.append(header);t.append(head);
 const body=el("tbody");for(const row of rows){const tr=el("tr");for(const c of columns)tr.append(el("td",(c.format??show)(row[c.field])));body.append(tr);}
 t.append(body);scroll.append(t);section.append(scroll);
}
function button(text:string,action:()=>void){const b=el("button",text);b.type="button";b.className="action secondary";b.addEventListener("click",action);return b;}
export function mountStatsPlayerProfile(section:HTMLElement,api:Api,scope:Scope,tmidNumber:number,onBack:()=>void,playerProfileEnabled=false){
 const view=el("div");view.className="stats-player-profile";section.replaceChildren(view);
 const title=el("h3","Player profile"),status=el("p");status.setAttribute("role","status");
 const content=el("div"),historyBox=el("div");
 const scrimContent=el("div");
 view.append(button("Back to players",onBack),title,status);
 if(playerProfileEnabled){const rating=el('section');view.append(rating);mountPlayerSeasonProfile(rating,api,scope.seasonId,tmidNumber);}
 view.append(content,scrimContent);
 mountScrimStatistics(scrimContent,api,scope.seasonId,{tmid:tmidNumber});
 let cursor:string|null=null,when:number|undefined,records:Row[]=[],pending=false;
 const more=button("Load older publications",()=>{if(cursor&&!pending)void load(cursor);});
 function showHistory(){historyBox.replaceChildren(el("h4","Match history"),el("p","Latest published results first. Dates are scheduled starts, not verified match completion times."));table(historyBox,records,historyColumns);if(cursor){more.disabled=pending;historyBox.append(more);}}
 async function load(next:string|null=null){
  if(pending)return;pending=true;more.disabled=true;status.textContent=next?"Loading more matches…":"Loading profile…";
  try{
   const params=new URLSearchParams({...scope,tmid:String(tmidNumber)});if(next)params.set("cursor",next);
   const p=await api<Profile>("/api/activity/statistics/player?"+params);
   if(!view.isConnected)return;
   if(p.schema!=="zenith.statistics-player.v1"||p.tmidNumber!==tmidNumber||p.seasonId!==scope.seasonId||p.division!==scope.division||p.stage!==scope.stage)throw Error();
   title.textContent=p.displayName+" · TM"+tmidNumber;
   if(p.status!=="ready"||!p.data){
    records=[];cursor=null;content.replaceChildren();
    status.textContent=p.status==="stale"?"Statistics changed. Reopen this profile for the latest results.":"Statistics are not available for this selection yet.";
    return;
   }
   if(next&&when!==p.asOf){content.replaceChildren();records=[];cursor=null;status.textContent="Statistics changed. Reopen the profile to refresh.";return;}
   const d=p.data;cursor=d.nextCursor;when=p.asOf;
   status.textContent=d.sourceCoverageComplete?"Reported match performance · "+scope.division:"Partial reported match performance · "+scope.division;
   if(next){records.push(...d.history);showHistory();return;}
   records=[...d.history];content.replaceChildren(el("h4","Match performance"),el("p","Reported points, finishes and respawns. Advanced timing metrics are not validated."));
   if(d.summary){
    const summary=el("dl");summary.className="summary-grid";
    for(const c of performance){const cell=el("div");cell.append(el("dt",c.label),el("dd",(c.format??show)(d.summary[c.field])));summary.append(cell);}content.append(summary);
   }else content.append(el("p","No observed match statistics in this season, division and stage."));
   content.append(el("h4","Franchise performance"));table(content,d.franchises,[{field:"displayName",label:"Franchise"},...performance]);
   content.append(el("h4","Map performance"));table(content,d.maps,[{field:"displayName",label:"Map"},...performance]);
   content.append(historyBox);showHistory();
  }catch{if(view.isConnected)status.textContent="Unable to load the player profile. Try again.";}
  finally{pending=false;more.disabled=false;}
 }
 void load();
}
