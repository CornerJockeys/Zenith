type Api=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Row=Record<string,string|number|null>;
type Response={schema:string;seasonId:string;window:string;policy:string;status:string;reviewed:number;cached:number;scoringVerified:false;competitiveCreditAllowed:false;players:Row[];history:Row[];historyTruncated?:boolean};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const cols:[string,string][]=[["displayName","Player"],["scrims","Scrims"],["maps","Maps"],["wins","Reported W"],["losses","Reported L"],["draws","Reported D"],["points","Points"],["pointsPerRound","Pts/round"],["finishes","Finishes"],["dnfs","DNFs"],["finishFraction","Finish %"],["winFraction","Reported win %"]];
const historyCols:[string,string][]=[["closedAt","Date"],["queueKey","Queue"],["outcome","Reported result"],["maps","Maps"],["points","Points"],["finishes","Finishes"],["dnfs","DNFs"]];
const format=(k:string,v:Row[string])=>v==null?"—":typeof v==="number"?(k==="closedAt"?new Date(v*1000).toLocaleDateString():k.endsWith("Fraction")?(v*100).toFixed(1)+"%":k==="pointsPerRound"?v.toFixed(2):String(v)):v;
function select(options:[string,string][]){const s=el("select");for(const [v,label] of options){const o=el("option",label);o.value=v;s.append(o);}return s;}
function label(text:string,node:HTMLElement){const l=el("label",text+" ");l.append(node);return l;}
export function mountScrimStatistics(root:HTMLElement,api:Api,seasonId:string,{tmid,onPlayer}: {tmid?:number;onPlayer?:(tmid:number)=>void}={}){
 const section=el("section");root.append(section);
 const window=select([["7d","Last 7 days"],["30d","Last 30 days"],["season","Season"]]);window.value="season";
 const policy=select([["competitive","Competitive queue"],["casual","Casual queue"]]);
 const bar=el("div");bar.className="stats-filter-row";
 const status=el("p");status.setAttribute("role","status");const results=el("div");
 const refresh=el("button","Refresh");refresh.type="button";refresh.className="action secondary";
 bar.append(label("Period",window),label("Policy",policy),refresh);
 section.append(el("h4",tmid?"Scrim performance":"Scrim leaders"),el("p","Reviewed reported performance only. Development sessions excluded. Divisions are not recorded on historical scrim plans. No competitive credit."),bar,status,results);
 let token=0,order="points",descending=true,current:Response|null=null;
 function table(list:Row[],columns:[string,string][],sortable=false){
  const wrap=el("div");wrap.className="stats-table-scroll";const t=el("table");t.className="stats-table";
  const head=el("thead"),hr=el("tr");
  for(const [k,title] of columns){const th=el("th");th.scope="col";if(sortable){const b=el("button",title+(order===k?(descending?" ↓":" ↑"):""));b.type="button";b.className="action secondary";b.onclick=()=>{if(order===k)descending=!descending;else{order=k;descending=k!=="displayName";}render();};th.append(b);}else th.textContent=title;hr.append(th);}head.append(hr);t.append(head);
  const body=el("tbody");const sorted=sortable?[...list].sort((a,b)=>{const x=a[order],y=b[order];if(x==null||y==null)return x==null?(y==null?0:1):-1;const n=typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y));return (descending?-n:n)||Number(a.tmidNumber)-Number(b.tmidNumber);}):list;
  for(const row of sorted){const tr=el("tr");for(const [k] of columns){const td=el("td");if(k==="displayName"&&onPlayer&&typeof row.tmidNumber==="number"){const b=el("button",format(k,row[k]));b.type="button";b.className="action secondary";b.onclick=()=>onPlayer(Number(row.tmidNumber));td.append(b);}else td.textContent=format(k,row[k]);tr.append(td);}body.append(tr);}t.append(body);wrap.append(t);results.append(wrap);
 }
 function render(){results.replaceChildren();if(!current||current.status!=="ready")return;if(!current.players.length){results.append(el("p","No reviewed scrim performance for this selection."));return;}table(current.players,cols,!tmid);if(tmid){results.append(el("h4","Recent scrims"));table(current.history,historyCols);if(current.historyTruncated)results.append(el("p","Showing the latest 50 reviewed scrims."));}}
 async function load(){const n=++token;current=null;results.replaceChildren();status.textContent="Loading scrim statistics…";
  try{const params=new URLSearchParams({seasonId,window:window.value,policy:policy.value});if(tmid)params.set("tmid",String(tmid));
   const r=await api<Response>("/api/activity/statistics/scrims?"+params);
   if(n!==token||!section.isConnected)return;
   if(r.schema!=="zenith.scrim-statistics.v1"||r.seasonId!==seasonId||r.window!==window.value||r.policy!==policy.value||r.competitiveCreditAllowed!==false||r.scoringVerified!==false)throw Error();
   current=r;status.textContent=r.status==="ready"?r.reviewed+" current reviewed sessions in scope.":r.status==="awaiting_refresh"?"Statistics are awaiting a refresh ("+r.cached+"/"+r.reviewed+" sessions cached).":"Statistics are unavailable for this scope.";render();
  }catch{if(n===token&&section.isConnected)status.textContent="Unable to load scrim statistics.";}
 }
 window.addEventListener("change",()=>{void load();});policy.addEventListener("change",()=>{void load();});refresh.addEventListener("click",()=>{void load();});void load();
}
