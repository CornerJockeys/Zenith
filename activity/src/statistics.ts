import {mountStatisticsScouting} from "./statistics-scouting";
import {mountStatisticsEligibility} from "./statistics-eligibility";
import {mountScrimStatistics} from "./scrim-statistics";
import {mountStatsPlayerProfile} from "./stats-player-profile";
type Api=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Row=Record<string,string|number|null>;
type Catalog={schema:string;seasons:{seasonId:string;name:string;status:string}[];seasonId:string|null;divisions:string[];stages:string[];scoutingDivisions?:string[]};
type Snapshot={schema:string;status:string;seasonId:string;division:string;stage:string;asOf?:number;data:null|{
 standings:{complete:boolean;ranked:boolean;eventsCounted:number;rows:Row[]};
 conferences:{ranked:boolean;calendarRevision:number|null;issues:string[];conferences:{conference:string;rows:Row[]}[];unassigned:Row[]};
 statistics:{sourceCoverageComplete:boolean;validatedPerformance:false;eventsCounted:number;ncpExcluded:number;players:Row[];teams:Row[]};
}};
type Column={key:string;label:string;format?:(value:Row[string])=>string};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const display=(v:Row[string])=>v==null?"—":String(v);
const ratio=(v:Row[string])=>typeof v==="number"?(v*100).toFixed(1)+"%":"—";
const average=(v:Row[string])=>typeof v==="number"?v.toFixed(2):"—";
const standingColumns:Column[]=[{key:"rank",label:"Rank"},{key:"displayName",label:"Franchise"},{key:"matches",label:"GP"},{key:"matchWins",label:"W"},{key:"matchLosses",label:"L"},{key:"matchDraws",label:"D"},{key:"mapWins",label:"Map W"},{key:"mapLosses",label:"Map L"},{key:"mapDifferential",label:"Map +/-"},{key:"leaguePoints",label:"Pts"},{key:"ncpForfeits",label:"NCP losses"}];
const performanceColumns:Column[]=[{key:"displayName",label:"Name"},{key:"matchesObserved",label:"Matches"},{key:"mapOccurrencesObserved",label:"Maps"},{key:"scoringRoundsObserved",label:"Rounds"},{key:"reportedPoints",label:"Points"},{key:"reportedPointsPerAppearance",label:"Pts/appearance",format:average},{key:"reportedFinishes",label:"Finishes"},{key:"reportedDnfs",label:"DNFs"},{key:"reportedFinishFraction",label:"Finish %",format:ratio},{key:"reportedRespawns",label:"Respawns"},{key:"reportedRespawnsPerAppearance",label:"Respawns/appearance",format:average}];

function sortRows(rows:Row[],key:string,descending:boolean){
 return [...rows].sort((a,b)=>{
  const left=a[key],right=b[key];
  if(left==null||right==null)return left==null?(right==null?0:1):-1;
  const delta=typeof left==="number"&&typeof right==="number"?left-right:String(left).localeCompare(String(right));
  return descending?-delta:delta;
 });
}
function fillOptions(select:HTMLSelectElement,options:{value:string;label:string}[],selected?:string|null){
 select.replaceChildren(...options.map(o=>{const node=el("option",o.label);node.value=o.value;return node;}));
 if(selected&&options.some(o=>o.value===selected))select.value=selected;
 select.disabled=options.length===0;
}
function control(label:string,node:HTMLElement){const wrapper=el("label",label+" ");wrapper.append(node);return wrapper;}
function action(label:string,click:()=>void){const node=el("button",label);node.type="button";node.className="action secondary";node.addEventListener("click",click);return node;}
export function mountStatisticsPanel(panel:HTMLElement,api:Api,playerProfileEnabled=false){
 const root=el("section");root.className="zenith-statistics";panel.append(root);
 const season=el("select"),division=el("select"),stage=el("select"),conference=el("select"),mode=el("select"),query=el("input");
 query.type="search";query.placeholder="Player name or TMID";query.maxLength=80;
 const toolbar=el("div");toolbar.className="stats-filter-row";
 const viewBar=el("div");viewBar.className="stats-filter-row";
 const status=el("p");status.setAttribute("role","status");status.setAttribute("aria-live","polite");
 const output=el("div");output.className="stats-output";
 const profileRoot=el("div");profileRoot.hidden=true;
 let searchSerial=0;let scoutingDivisions:string[]=[];const scoutingOption=el("option","Scouting");scoutingOption.value="scouting";
 let serial=0,data:Snapshot|null=null,order="rank",descending=false;
 fillOptions(mode,[{value:"standings",label:"Standings"},{value:"players",label:"Match player stats"},{value:"teams",label:"Match team stats"},{value:"scrims",label:"Scrim leaders"},{value:"eligibility",label:"Eligibility and usage"},{value:"directory",label:"Player profiles"}]);
 const confControl=control("Conference",conference),searchControl=control("Search",query);
 toolbar.append(control("Season",season),control("Division",division),control("Stage",stage),action("Refresh",()=>{if(season.value&&division.value&&stage.value)void loadSnapshot();else void loadCatalog(season.value||undefined);}));
 viewBar.append(control("View",mode),confControl,searchControl);
 root.append(toolbar,viewBar,status,output,profileRoot);
 const live=(token:number)=>token===serial&&root.isConnected;
 function closeProfile(){profileRoot.replaceChildren();profileRoot.hidden=true;output.hidden=false;}
 function openProfile(tmid:number){
  if(!season.value)return;
  searchSerial++;output.hidden=true;profileRoot.hidden=false;
  if(!division.value||!stage.value){profileRoot.replaceChildren(action("Back to players",closeProfile));mountScrimStatistics(profileRoot,api,season.value,{tmid});return;}
  mountStatsPlayerProfile(profileRoot,api,{seasonId:season.value,division:division.value,stage:stage.value},tmid,()=>{closeProfile();},playerProfileEnabled);
 }
 function showTable(list:Row[],columns:Column[]){
  const table=el("table");table.className="stats-table";
  const head=el("thead"),tr=el("tr");
  for(const col of columns){
   const th=el("th"),button=action(col.label+(order===col.key?(descending?" ↓":" ↑"):""),()=>{if(order===col.key)descending=!descending;else{order=col.key;descending=col.key!=="rank"&&col.key!=="conferenceRank"&&col.key!=="displayName"&&col.key!=="tmidNumber";}render();});
   th.scope="col";if(order===col.key)th.setAttribute("aria-sort",descending?"descending":"ascending");th.append(button);tr.append(th);
  }
  head.append(tr);table.append(head);const body=el("tbody");
  for(const row of sortRows(list,order,descending)){
   const r=el("tr");for(const col of columns){
    const cell=el("td");if(col.key==="displayName"&&typeof row.tmidNumber==="number")cell.append(action(display(row[col.key]),()=>openProfile(Number(row.tmidNumber))));
    else cell.textContent=(col.format??display)(row[col.key]);r.append(cell);
   }body.append(r);
  }
  table.append(body);const scroll=el("div");scroll.className="stats-table-scroll";scroll.append(table);output.append(scroll);
  if(!list.length)output.append(el("p","No matching statistics."));
 }
 function render(){
  output.replaceChildren();
  const view=mode.value;
  division.disabled=view==="scrims"||!division.options.length;stage.disabled=view==="scrims"||!stage.options.length;
  confControl.hidden=view!=="standings";searchControl.hidden=view!=="players";
  if(view==="scouting"){if(season.value&&scoutingDivisions.includes(division.value)&&stage.value)mountStatisticsScouting(output,api,{seasonId:season.value,division:division.value,stage:stage.value},openProfile);return;}
  if(view==="eligibility"){if(season.value&&division.value&&stage.value)mountStatisticsEligibility(output,api,{seasonId:season.value,division:division.value,stage:stage.value});return;}
  if(view==="scrims"){if(season.value)mountScrimStatistics(output,api,season.value,{onPlayer:openProfile});return;}
  if(view==="directory"){
   const form=el("form");form.className="stats-filter-row";const field=el("input");field.type="search";field.placeholder="Trackmania name or TMID";field.minLength=2;field.maxLength=80;field.required=true;
   const submit=el("button","Find player");submit.type="submit";submit.className="action secondary";
   const results=el("div");results.className="stats-output";form.append(control("Player",field),submit);
   output.append(form,results);results.append(el("p","Search active registered players, including players without recorded match statistics."));
   form.addEventListener("submit",event=>{
    event.preventDefault();const value=field.value.trim();if(value.length<2)return;const token=++searchSerial;
    results.replaceChildren(el("p","Searching players…"));
    void api<{schema:string;players:{tmidNumber:number;displayName:string}[]}>("/api/activity/statistics/players?search="+encodeURIComponent(value)).then(v=>{
     if(token!==searchSerial||!results.isConnected||mode.value!=="directory")return;
     if(v.schema!=="zenith.statistics-player-search.v1")throw Error();
     results.replaceChildren(...v.players.map(p=>action(p.displayName+" · TM"+p.tmidNumber,()=>openProfile(p.tmidNumber))));
     if(!v.players.length)results.append(el("p","No matching active players."));
    }).catch(()=>{if(token===searchSerial&&results.isConnected)results.replaceChildren(el("p","Player search is unavailable."));});
   });return;
  }
  if(!data?.data)return;
  const d=data.data;
  if(view==="standings"){
   const selected=conference.value;
   if(!d.standings.ranked)output.append(el("p","Standings are incomplete or ranking policy is not configured. No official ranks are shown."));
   if(selected==="all"){showTable(d.standings.rows,standingColumns);}
   else{
    if(!d.conferences.ranked)output.append(el("p","Conference ranking is unavailable until assignments and result coverage are complete."));
    const group=d.conferences.conferences.find(g=>"conference:"+g.conference===selected);
    const list=selected==="unassigned"?d.conferences.unassigned:group?.rows??[];
    showTable(list,[{key:"conferenceRank",label:"Conf. rank"},{key:"divisionRank",label:"Div. rank"},...standingColumns.slice(1)]);
   }
  }else{
   const s=d.statistics;
   output.append(el("p",s.sourceCoverageComplete?"Reported match performance; advanced timing and placement metrics are not validated.":"Partial reported match performance; some recordings or metrics are unavailable."));
   if(view==="players"){
    const search=query.value.trim().toLowerCase();
    const list=s.players.filter(r=>!search||String(r.displayName).toLowerCase().includes(search)||("tm"+r.tmidNumber).includes(search));
    showTable(list,[{key:"tmidNumber",label:"TMID",format:v=>v==null?"—":"TM"+v},...performanceColumns]);
   }else showTable(s.teams,performanceColumns);
  }
 }
 async function loadSnapshot(){
  const token=++serial;searchSerial++;closeProfile();data=null;output.replaceChildren();
  for(const option of Array.from(division.options))option.disabled=mode.value==="scouting"&&!scoutingDivisions.includes(option.value);
  if(mode.value==="scouting"&&!scoutingDivisions.includes(division.value))division.value=scoutingDivisions[0]??"";
  if(mode.value==="scrims"||mode.value==="eligibility"||mode.value==="scouting"){status.textContent=mode.value!=="scrims"&&(!season.value||!division.value||!stage.value)?"No competition division is configured.":"";render();return;}
  if(!season.value||!division.value||!stage.value){status.textContent="No competition division is configured.";render();return;}
  status.textContent="Loading statistics…";
  try{
   const params=new URLSearchParams({seasonId:season.value,division:division.value,stage:stage.value});
   const result=await api<Snapshot>("/api/activity/statistics?"+params);
   if(!live(token))return;
   if(result.schema!=="zenith.league-statistics.v1"||result.seasonId!==season.value||result.division!==division.value||result.stage!==stage.value)throw Error();
   data=result;
   if(result.status!=="ready"||!result.data){
    status.textContent=({missing:"Statistics have not been calculated for this selection.",stale:"Statistics are awaiting a refresh after competition changes.",building:"Statistics are being calculated.",failed:"Statistics could not be calculated."} as Record<string,string>)[result.status]??"Statistics are unavailable.";
    render();return;
   }
   status.textContent=result.asOf?"Updated "+new Date(result.asOf*1000).toLocaleString():"";
   const groups=result.data.conferences;
   fillOptions(conference,[{value:"all",label:"All conferences"},...groups.conferences.map(g=>({value:"conference:"+g.conference,label:g.conference})),...(groups.unassigned.length?[{value:"unassigned",label:"Unassigned"}]:[])]);
   order=mode.value==="standings"?"rank":"reportedPoints";descending=mode.value!=="standings";
   render();
  }catch{if(live(token))status.textContent="Unable to load statistics. Try refreshing.";}
 }
 async function loadCatalog(selected?:string){
  const token=++serial;searchSerial++;closeProfile();data=null;output.replaceChildren();status.textContent="Loading seasons…";
  division.disabled=true;stage.disabled=true;
  try{
   const response=await api<Catalog>("/api/activity/statistics"+(selected?"?seasonId="+encodeURIComponent(selected):""));
   if(!live(token))return;
   if(response.schema!=="zenith.statistics-catalog.v1")throw Error();
   fillOptions(season,response.seasons.map(s=>({value:s.seasonId,label:s.name})),response.seasonId);
   scoutingDivisions=(response.scoutingDivisions??[]).filter(d=>response.divisions.includes(d));
   if(scoutingDivisions.length&&!mode.contains(scoutingOption))mode.append(scoutingOption);else if(!scoutingDivisions.length){if(mode.value==="scouting")mode.value="standings";scoutingOption.remove();}
   fillOptions(division,response.divisions.map(v=>({value:v,label:v})));
   fillOptions(stage,response.stages.map(v=>({value:v,label:v.charAt(0).toUpperCase()+v.slice(1)})),"regular");
   await loadSnapshot();
  }catch{if(live(token))status.textContent="Unable to load seasons. Try reopening Stats.";}
 }
 season.addEventListener("change",()=>{void loadCatalog(season.value);});
 division.addEventListener("change",()=>{void loadSnapshot();});stage.addEventListener("change",()=>{void loadSnapshot();});
 mode.addEventListener("change",()=>{searchSerial++;closeProfile();order=mode.value==="standings"?"rank":"reportedPoints";descending=mode.value!=="standings";if(mode.value==="standings")conference.value="all";void loadSnapshot();});
 conference.addEventListener("change",()=>{order=conference.value==="all"?"rank":"conferenceRank";descending=false;render();});
 query.addEventListener("input",render);
 confControl.hidden=false;searchControl.hidden=true;
 void loadCatalog();
}
