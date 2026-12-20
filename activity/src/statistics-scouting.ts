type Api=<T>(path:string,init?:RequestInit)=>Promise<T>;
type Scope={seasonId:string;division:string;stage:string};
type Value=string|number|null;
type Player={tmidNumber:number;displayName:string;rosterStatus:string;division:string|null;franchiseKey:string|null;match:Record<string,Value>|null;scrim:Record<string,Value>|null};
type Data={schema:string;seasonId:string;division:string;stage:string;window:string;status:string;players:Player[];rosterClassificationConfirmed:boolean;match?:{status:string;coverageComplete:boolean;asOf:number|null};scrim?:{status:string;coverageComplete:boolean;asOf:number|null};competitiveCreditAllowed:false};
type Column={label:string;get:(p:Player)=>Value;format?:(v:Value)=>string;ascending?:boolean};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const choose=(values:[string,string][])=>{const s=el("select");for(const [value,label] of values){const o=el("option",label);o.value=value;s.append(o);}return s;};
function label(name:string,n:HTMLElement){const l=el("label",name+" ");l.append(n);return l;}
const show=(v:Value)=>v===null?"—":String(v);
const ratio=(v:Value)=>typeof v==="number"?(100*v).toFixed(1)+"%":"—";
const avg=(v:Value)=>typeof v==="number"?v.toFixed(2):"—";
const statusLabel=(s:string)=>s==="signed"?"Signed":s==="unsigned"?"Unsigned":"Unconfirmed";
const cols:Column[]=[
 {label:"Player",get:p=>p.displayName,ascending:true},{label:"TMID",get:p=>"TM"+p.tmidNumber,ascending:true},{label:"Roster status",get:p=>statusLabel(p.rosterStatus),ascending:true},{label:"Division",get:p=>p.division??"Unclassified",ascending:true},{label:"Franchise",get:p=>p.franchiseKey,ascending:true},
 {label:"Matches",get:p=>p.match?.matchesObserved??null},{label:"Match points",get:p=>p.match?.reportedPoints??null},{label:"Match pts/appearance",get:p=>p.match?.reportedPointsPerAppearance??null,format:avg},{label:"Match finish %",get:p=>p.match?.reportedFinishFraction??null,format:ratio},
 {label:"Scrims",get:p=>p.scrim?.scrims??null},{label:"Scrim points",get:p=>p.scrim?.points??null},{label:"Scrim pts/round",get:p=>p.scrim?.pointsPerRound??null,format:avg},{label:"Scrim finish %",get:p=>p.scrim?.finishFraction??null,format:ratio},{label:"Scrim reported win %",get:p=>p.scrim?.winFraction??null,format:ratio}
];
export function mountStatisticsScouting(container:HTMLElement,api:Api,scope:Scope,onPlayer:(tmid:number)=>void){
 const root=el("section");container.append(root);
 const filter=choose([["unsigned","Unsigned"],["signed","Signed"],["unconfirmed","Unconfirmed"],["all","All registered"]]);
 const window=choose([["7d","Last 7 days"],["30d","Last 30 days"],["season","Season"]]);window.value="30d";
 const search=el("input");search.type="search";search.placeholder="Name or TMID";search.maxLength=80;
 const bar=el("div");bar.className="stats-filter-row";const refresh=el("button","Refresh");refresh.type="button";refresh.className="action secondary";
 bar.append(label("Roster status",filter),label("Scrim period",window),label("Search",search),refresh);
 const status=el("p");status.setAttribute("role","status");const results=el("div");
 root.append(el("h4","Scouting"),el("p","Approved active season registrants. Unsigned does not mean cleared to sign; unclassified players have no confirmed division. Match statistics use the selected division and stage; scrim statistics cover competitive queues across divisions and are reported, not verified. Missing observations are not zero."),bar,status,results);
 let serial=0,data:Data|null=null,sort=9,descending=true;
 function render(){
  results.replaceChildren();if(data?.status!=="ready")return;
  const query=search.value.trim().toLowerCase();
  const rows=data.players.filter(p=>(filter.value==="all"||p.rosterStatus===filter.value)&&(!query||p.displayName.toLowerCase().includes(query)||("tm"+p.tmidNumber).includes(query)||String(p.tmidNumber)===query));
  rows.sort((a,b)=>{const x=cols[sort].get(a),y=cols[sort].get(b);if(x===null||y===null)return x===null?(y===null?a.tmidNumber-b.tmidNumber:1):-1;const delta=typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y));return (descending?-delta:delta)||a.tmidNumber-b.tmidNumber;});
  results.append(el("p",rows.length+" matching players"));
  if(!rows.length){results.append(el("p","No matching registered players."));return;}
  const wrap=el("div"),t=el("table"),head=el("thead"),hr=el("tr");wrap.className="stats-table-scroll";t.className="stats-table";
  cols.forEach((c,i)=>{const th=el("th"),b=el("button",c.label+(sort===i?(descending?" ↓":" ↑"):""));th.scope="col";if(sort===i)th.setAttribute("aria-sort",descending?"descending":"ascending");b.type="button";b.className="action secondary";b.onclick=()=>{if(sort===i)descending=!descending;else{sort=i;descending=!c.ascending;}render();};th.append(b);hr.append(th);});head.append(hr);t.append(head);
  const body=el("tbody");for(const p of rows){const tr=el("tr");cols.forEach((c,i)=>{const td=el("td"),value=(c.format??show)(c.get(p));if(i===0){const b=el("button",value);b.type="button";b.className="action secondary";b.onclick=()=>onPlayer(p.tmidNumber);td.append(b);}else td.textContent=value;tr.append(td);});body.append(tr);}t.append(body);wrap.append(t);results.append(wrap);
 }
 async function load(){
  const n=++serial;data=null;results.replaceChildren();status.textContent="Loading scouting board…";refresh.disabled=true;
  try{const r=await api<Data>("/api/activity/statistics/scouting?"+new URLSearchParams({...scope,window:window.value}));
   if(n!==serial||!root.isConnected)return;
   if(r.schema!=="zenith.statistics-scouting.v1"||r.seasonId!==scope.seasonId||r.division!==scope.division||r.stage!==scope.stage||r.window!==window.value||r.competitiveCreditAllowed!==false)throw Error();
   data=r;if(r.status!=="ready"){status.textContent=r.status==="stale"?"Roster or match statistics changed. Refresh to retry.":"Scouting unavailable for this scope.";return;}
   status.textContent=(r.rosterClassificationConfirmed?"":"Division roster not confirmed. ")+
    "Match data: "+(r.match?.status==="ready"?(r.match.coverageComplete?"reviewed coverage":"partial coverage"):"awaiting snapshot")+". Scrim data: "+(r.scrim?.status==="ready"?"reviewed candidates only":"awaiting refresh")+".";
   render();
  }catch{if(n===serial&&root.isConnected)status.textContent="Scouting is unavailable or your access has changed.";}
  finally{if(n===serial)refresh.disabled=false;}
 }
 window.onchange=()=>void load();filter.onchange=render;search.oninput=render;refresh.onclick=()=>void load();void load();
}
