type Api=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Row=Record<string,string|number|boolean|null>;
type Scope={seasonId:string;division:string;stage:string};
type Result={schema:string;seasonId:string;division:string;stage:string;scope:string;teamAvailable:boolean;eligibility:{status:string;asOf:number|null;complete:boolean;rows:Row[]};usage:{status:string;asOf:number|null;complete:boolean;limit:number|null;slots:Row[];personal:Row[]}};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const format=(x:Row[string])=>x==null?"Unknown":typeof x==="boolean"?(x?"Yes":"No"):String(x);
const table=(root:HTMLElement,rows:Row[],columns:[string,string][])=>{
 if(!rows.length){root.append(el("p","No visible records for this selection."));return;}
 const wrap=el("div"),t=el("table"),head=el("thead"),hr=el("tr");wrap.className="stats-table-scroll";t.className="stats-table";
 for(const [,label] of columns){const th=el("th",label);th.scope="col";hr.append(th);}head.append(hr);t.append(head);
 const body=el("tbody");for(const row of rows){const r=el("tr");for(const [key] of columns)r.append(el("td",format(row[key])));body.append(r);}t.append(body);wrap.append(t);root.append(wrap);
};
function availability(status:string,asOf:number|null,complete:boolean){
 if(status!=="ready")return status==="not_current"?"Current hourly eligibility is available only for the active season.":status==="stale"?"Awaiting refresh.":status==="missing"?"No calculated snapshot yet.":"Snapshot unavailable ("+status+").";
 return (asOf?"As of "+new Date(asOf*1000).toLocaleString()+". ":"")+(complete?"Complete reviewed coverage.":"Incomplete reviewed coverage; unknown limits are not clearance.");
}
export function mountStatisticsEligibility(container:HTMLElement,api:Api,scope:Scope){
 const root=el("section");container.append(root);
 const bar=el("div");bar.className="stats-filter-row";const select=el("select"),self=el("option","My eligibility and usage"),team=el("option","Authorized team rosters");self.value="self";team.value="team";select.append(self);
 const label=el("label","Scope ");label.append(select);const refresh=el("button","Refresh");refresh.type="button";refresh.className="action secondary";bar.append(label,refresh);
 const status=el("p");status.setAttribute("role","status");const result=el("div");root.append(bar,status,result);
 let serial=0;
 async function load(){
  const id=++serial;const chosen=select.value;status.textContent="Loading eligibility and usage…";result.replaceChildren();refresh.disabled=true;select.disabled=true;
  try{
   const data=await api<Result>("/api/activity/statistics/eligibility?"+new URLSearchParams({...scope,scope:chosen}));
   if(id!==serial||!root.isConnected)return;
   if(data.schema!=="zenith.statistics-eligibility.v1"||data.seasonId!==scope.seasonId||data.division!==scope.division||data.stage!==scope.stage||data.scope!==chosen)throw Error();
   if(data.teamAvailable&&!select.contains(team))select.append(team);else if(!data.teamAvailable&&select.contains(team))team.remove();
   status.textContent="";
   const e=data.eligibility,u=data.usage;
   result.append(el("h4","Reviewed eligibility"),el("p","Eligibility dates use Eastern time. Scrim previews do not authorize competition."),el("p",availability(e.status,e.asOf,e.complete)));
   if(e.status==="ready")table(result,e.rows,[["displayName","Player"],["franchiseKey","Franchise"],["eligible","Eligible"],["eligibleThrough","Eligible through"],["daysRemaining","Days left"],["warning","Expires soon"]]);
   result.append(el("h4","Slot usage · "+scope.stage),el("p","Slot usage includes reviewed NCP charges; played matches are counted separately. This is not a live match permission decision."),el("p",availability(u.status,u.asOf,u.complete)));
   if(u.status==="ready"){
    result.append(el("p","Configured slot limit: "+format(u.limit)));
    table(result,u.slots,[["displayName","Current player"],["franchiseKey","Franchise"],["slotKey","Slot"],["observedCurrentEpochCharges","Current slot uses"],["observedLifetimeCharges","Lifetime slot uses"],["remaining","Remaining"],["usageAllowed","Within limit"]]);
    result.append(el("h4","Personal participation"));
    table(result,u.personal,[["displayName","Player"],["playedMatches","Reviewed matches played"],["ncpCharges","NCP charges"]]);
   }
  }catch{if(id===serial&&root.isConnected){status.textContent="Unable to load this eligibility or usage scope.";if(chosen==="team"){team.remove();select.value="self";}}}
  finally{if(id===serial){refresh.disabled=false;select.disabled=false;}}
 }
 refresh.addEventListener("click",()=>void load());select.addEventListener("change",()=>void load());void load();
}
