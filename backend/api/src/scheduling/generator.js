import {normalizeCalendar} from "./season-structure.js";
const pairKey=(a,b)=>a<b?a+":"+b:b+":"+a;
const quota=(d,w,t)=>Object.hasOwn(d.weeklyQuotas[w].overrides,t)?d.weeklyQuotas[w].overrides[t]:d.weeklyQuotas[w].default;
function rank(seed,w,a,b){
 let h=(seed^Math.imul(w+1,0x9e3779b1)^Math.imul(a+1,0x85ebca6b)^Math.imul(b+1,0xc2b2ae35))>>>0;
 h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);return (h^(h>>>16))>>>0;
}
// Orient an undirected multigraph via Euler walks, joining odd-degree vertices to a dummy node.
// Every real team has home/away count difference at most one.
function orient(edges,n){
 const graph=Array.from({length:n+1},()=>[]);
 const links=edges.map(e=>[e.a,e.b]);
 const add=(a,b,id)=>{graph[a].push(id);graph[b].push(id);};
 links.forEach(([a,b],i)=>add(a,b,i));
 for(let i=0;i<n;i++)if(graph[i].length%2){const id=links.length;links.push([i,n]);add(i,n,id);}
 const used=new Set(),direction=[];
 for(let root=0;root<=n;root++){
  const stack=[root];
  while(stack.length){
   const a=stack[stack.length-1];
   while(graph[a].length&&used.has(graph[a][graph[a].length-1]))graph[a].pop();
   if(!graph[a].length){stack.pop();continue;}
   const id=graph[a].pop();used.add(id);
   const [u,v]=links[id],b=u===a?v:u;
   direction[id]=[a,b];stack.push(b);
  }
 }
 return direction.slice(0,edges.length);
}
// Bounded constraint search. Exhausted search is distinct from proven infeasibility.
export function generateFixtures(config,divisionKey,seed,{nodeLimit=20000}={}){
 const calendar=normalizeCalendar(config);
 const d=calendar.divisions.find(x=>x.key===divisionKey);
 if(!d)throw Error("division_not_found");
 if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw Error("invalid_fixture_seed");
 if(!Number.isSafeInteger(nodeLimit)||nodeLimit<1||nodeLimit>20000)throw Error("invalid_search_limit");
 const teams=d.teams,n=teams.length,weeks=calendar.weeks.filter(w=>w.kind==="regular");
 const c=d.constraints,qs=weeks.map(w=>teams.map(t=>quota(d,w.key,t.key)));
 const bounds=Array.from({length:n},()=>Array(n));
 const counts=Array.from({length:n},()=>Array(n).fill(0)),cross=Array(n).fill(0),unique=Array(n).fill(0);
 const different=(i,j)=>teams[i].conference!==teams[j].conference;
 const rivalry=new Map(c.rivalries.map(r=>[JSON.stringify(r.teams),r]));
 for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
  const base=different(i,j)?c.crossConference:c.sameConference;
  const r=rivalry.get(JSON.stringify([teams[i].key,teams[j].key].sort()));
  const bound={min:Math.max(base.min,r?.min??0),max:Math.min(base.max,r?.max??240)};
  bounds[i][j]=bounds[j][i]=bound;
  if(bound.min>bound.max)return {status:"infeasible",reason:"conflicting_pair_constraints",nodes:0};
 }
 const future=Array.from({length:weeks.length+1},()=>Array(n).fill(0));
 for(let w=weeks.length-1;w>=0;w--)for(let i=0;i<n;i++)future[w][i]=future[w+1][i]+qs[w][i];
 const futurePairs=Array.from({length:weeks.length+1},()=>Array.from({length:n},()=>Array(n).fill(0)));
 for(let w=weeks.length-1;w>=0;w--)for(let i=0;i<n;i++)for(let j=0;j<n;j++)futurePairs[w][i][j]=futurePairs[w+1][i][j]+(qs[w][i]>0&&qs[w][j]>0?1:0);
 const edges=[];let nodes=0,limited=false;
 function search(w,remaining,used){
  if(++nodes>nodeLimit){limited=true;return false;}
  if(w===weeks.length)return teams.every((_,i)=>unique[i]>=c.minUniqueOpponents&&cross[i]>=c.crossConferenceGames.min&&cross[i]<=c.crossConferenceGames.max&&teams.every((_,j)=>i===j||counts[i][j]>=bounds[i][j].min));
  let chosen=-1,options=[];
  for(let i=0;i<n;i++){
   const total=remaining[i]+future[w+1][i];
   if(cross[i]>c.crossConferenceGames.max||cross[i]+total<c.crossConferenceGames.min||unique[i]+total<c.minUniqueOpponents)return false;
   let deficit=0;const candidates=[];
   for(let j=0;j<n;j++)if(i!==j){
    const b=bounds[i][j],missing=Math.max(0,b.min-counts[i][j]);
    deficit+=missing;
    const canNow=remaining[i]>0&&remaining[j]>0&&!used.has(pairKey(i,j))&&counts[i][j]<b.max;
    const opportunities=(canNow?1:0)+futurePairs[w+1][i][j];
    if(missing>opportunities)return false;
    if(canNow&&(!different(i,j)||(cross[i]<c.crossConferenceGames.max&&cross[j]<c.crossConferenceGames.max)))candidates.push(j);
   }
   if(deficit>total||remaining[i]>candidates.length)return false;
   if(remaining[i]>0&&(chosen===-1||candidates.length-remaining[i]<options.length-remaining[chosen]||(candidates.length-remaining[i]===options.length-remaining[chosen]&&remaining[i]>remaining[chosen]))){chosen=i;options=candidates;}
  }
  if(chosen===-1)return search(w+1,qs[w+1]?[...qs[w+1]]:[],new Set());
  const i=chosen;
  options.sort((a,b)=>(Math.max(0,bounds[i][b].min-counts[i][b])-Math.max(0,bounds[i][a].min-counts[i][a]))||counts[i][a]-counts[i][b]||remaining[b]-remaining[a]||rank(seed,w,i,a)-rank(seed,w,i,b));
  for(const j of options){
   const k=pairKey(i,j),first=counts[i][j]===0,isCross=different(i,j);
   remaining[i]--;remaining[j]--;counts[i][j]++;counts[j][i]++;used.add(k);
   if(first){unique[i]++;unique[j]++;}if(isCross){cross[i]++;cross[j]++;}
   edges.push({w,a:i,b:j});
   if(search(w,remaining,used))return true;
   edges.pop();remaining[i]++;remaining[j]++;counts[i][j]--;counts[j][i]--;used.delete(k);
   if(first){unique[i]--;unique[j]--;}if(isCross){cross[i]--;cross[j]--;}
   if(limited)return false;
  }
  return false;
 }
 if(!search(0,[...qs[0]],new Set()))return {status:limited?"search_limit":"infeasible",reason:limited?"bounded_search_exhausted":"no_schedule_satisfies_constraints",nodes};
 const direction=orient(edges,n);
 const fixtures=edges.map((e,i)=>({roundKey:weeks[e.w].key,division:divisionKey,homeTeamKey:teams[direction[i][0]].key,awayTeamKey:teams[direction[i][1]].key}));
 const diagnostics=teams.map((t,i)=>({teamKey:t.key,games:future[0][i],uniqueOpponents:unique[i],crossConferenceGames:cross[i],home:fixtures.filter(f=>f.homeTeamKey===t.key).length,away:fixtures.filter(f=>f.awayTeamKey===t.key).length,byes:qs.filter(q=>q[i]===0).length}));
 return {status:"ready",fixtures,diagnostics,nodes};
}
