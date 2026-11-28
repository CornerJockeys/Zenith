// Explicit draft rules only. No default format, random selection or timeout
// fallback. A replay cannot grant team authority or provision a room.
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const uid=x=>typeof x==="string"&&x.length>0&&x.length<=120&&x===x.trim()&&!/[\u0000-\u001f\u007f]/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(x,fields)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&Object.keys(x).every(k=>fields.includes(k));
const fail=x=>{throw Error(x)};
export function normalizePickBanDraft(x){
 if(!exact(x,["poolRevision","pool","turns","mapCount","appendLastRemaining","opensAt","closesAt"])||!key(x.poolRevision)||!Array.isArray(x.pool)||x.pool.length<1||x.pool.length>32
 ||!Array.isArray(x.turns)||x.turns.length>32||!int(x.mapCount,1,32)||typeof x.appendLastRemaining!=="boolean"
 ||!int(x.opensAt,1)||!int(x.closesAt,x.opensAt+1))fail("invalid_pick_ban_draft");
 const pool=x.pool.map(m=>{if(!exact(m,["key","uid"])||!key(m.key)||!uid(m.uid))fail("invalid_pick_ban_pool");return {key:m.key,uid:m.uid};});
 if(new Set(pool.map(m=>m.key)).size!==pool.length||new Set(pool.map(m=>m.uid)).size!==pool.length)fail("invalid_pick_ban_pool");
 const turns=x.turns.map(t=>{if(!exact(t,["side","action","seconds"])||!["home","away"].includes(t.side)||!["pick","ban"].includes(t.action)||!int(t.seconds,1,86400))fail("invalid_pick_ban_turn");return {side:t.side,action:t.action,seconds:t.seconds};});
 if(turns.length>pool.length||turns.filter(t=>t.action==="pick").length+Number(x.appendLastRemaining)!==x.mapCount||x.appendLastRemaining&&pool.length-turns.length!==1||turns.length===0&&!x.appendLastRemaining)fail("invalid_pick_ban_draft");
 return {poolRevision:x.poolRevision,pool,turns,mapCount:x.mapCount,appendLastRemaining:x.appendLastRemaining,opensAt:x.opensAt,closesAt:x.closesAt};
}
export function replayPickBanDraft(input,actions,{now}){
 const draft=normalizePickBanDraft(input);
 if(!int(now,1)||!Array.isArray(actions)||actions.length>draft.turns.length)fail("invalid_pick_ban_history");
 const remaining=new Map(draft.pool.map(m=>[m.key,m])),picked=[],banned=[];
 let previousAt=draft.opensAt;
 for(const [i,a] of actions.entries()){
  const turn=draft.turns[i],deadline=Math.min(draft.closesAt,previousAt+turn.seconds);
  if(!exact(a,["turnIndex","side","action","mapKey","at"])||a.turnIndex!==i||a.side!==turn.side||a.action!==turn.action||!remaining.has(a.mapKey)||!int(a.at,previousAt)||a.at>=deadline||a.at>now)fail("invalid_pick_ban_history");
  const m=remaining.get(a.mapKey);remaining.delete(a.mapKey);
  (a.action==="pick"?picked:banned).push({...m,side:a.side,turnIndex:i});previousAt=a.at;
 }
 const done=actions.length===draft.turns.length;
 if(done&&draft.appendLastRemaining){if(remaining.size!==1)fail("invalid_pick_ban_history");const m=[...remaining.values()][0];picked.push({...m,side:null,turnIndex:null});remaining.delete(m.key);}
 const turn=done?null:draft.turns[actions.length],deadline=turn?Math.min(draft.closesAt,previousAt+turn.seconds):null;
 const status=done?"complete":now<draft.opensAt?"not_open":now>=deadline?"expired":"awaiting_turn";
 return {status,revision:actions.length,nextTurn:turn?{turnIndex:actions.length,...turn,deadline}:null,picked,banned,remaining:[...remaining.values()],orderedMapUids:done?picked.map(m=>m.uid):null,
  policyAdopted:false,teamAuthorityConfirmed:false,providerWriteAllowed:false,joinAuthorized:false};
}
export function applyPickBanDraftAction(draft,actions,input,{now}){
 const state=replayPickBanDraft(draft,actions,{now});
 if(!exact(input,["expectedRevision","side","action","mapKey"])||input.expectedRevision!==state.revision)fail("pick_ban_draft_conflict");
 if(state.status!=="awaiting_turn")fail("pick_ban_draft_not_open");
 const event={turnIndex:state.revision,side:input.side,action:input.action,mapKey:input.mapKey,at:now};
 const next=[...actions,event];return {event,state:replayPickBanDraft(draft,next,{now})};
}
