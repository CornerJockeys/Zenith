import {normalizePickBanDraft,replayPickBanDraft,applyPickBanDraftAction} from "./pick-ban-preview.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min)=>Number.isSafeInteger(x)&&x>=min;
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,"0")).join("");
async function scope(db,a){
 if(!key(a.leagueId)||!key(a.matchId)||!int(a.actorTmidNumber,1))fail("invalid_pick_ban_scope");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
 const m=await db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(a.leagueId,a.matchId).first();
 if(!m)fail("pick_ban_match_not_found");return m;
}
export async function readCurrentPickBanPool(db,a,m){
 const rows=(await db.prepare("SELECT lm.map_id,lm.map_uid,sm.slot_order,sm.updated_at AS assigned_updated_at,lm.updated_at AS map_updated_at FROM season_maps sm JOIN league_maps lm ON lm.league_id=sm.league_id AND lm.map_id=sm.map_id WHERE sm.league_id=? AND sm.season_id=? AND sm.round_key=? AND sm.status='active' AND lm.status='active' ORDER BY sm.slot_order,lm.map_id LIMIT 33").bind(a.leagueId,m.season_id,m.round_key).all()).results??[];
 if(rows.length<1||rows.length>32||rows.some(x=>!key(x.map_id)||typeof x.map_uid!=="string"||!x.map_uid.trim()))return null;
 return {poolRevision:await hash([m.season_id,m.round_key,rows]),pool:rows.map(x=>({key:x.map_id,uid:x.map_uid}))};
}
const latest=(db,a,v)=>db.prepare("SELECT * FROM match_pick_ban_draft_history WHERE league_id=? AND match_id=? AND schedule_version=? ORDER BY revision DESC LIMIT 1").bind(a.leagueId,a.matchId,v).first();
const decode=(r,now)=>r?{revision:r.revision,requestId:r.request_id,actorTmidNumber:r.actor_tmid_number,recordedAt:r.recorded_at,reason:r.reason,draft:JSON.parse(r.draft_json),actions:JSON.parse(r.actions_json),state:replayPickBanDraft(JSON.parse(r.draft_json),JSON.parse(r.actions_json),{now})}:null;
export async function readMatchPickBanDraft(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const generation=await gen(db,a.leagueId),m=await scope(db,a),v=a.scheduleVersion??m.schedule_version;
 if(!int(v,1))fail("invalid_pick_ban_scope");
 const r=await latest(db,a,v),currentPool=await readCurrentPickBanPool(db,a,m),entry=decode(r,now);
 const stale=!!r&&(m.schedule_version!==v||m.status!=="scheduled"||m.season_id!==r.season_id||m.round_key!==r.round_key||currentPool?.poolRevision!==entry.draft.poolRevision);
 if(generation!==await gen(db,a.leagueId))fail("pick_ban_draft_conflict");
 return {leagueId:a.leagueId,matchId:a.matchId,scheduleVersion:v,generation,currentPool,entry,stale,providerWriteAllowed:false,officialMapAssignment:false};
}
export async function writeMatchPickBanDraft(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const m=await scope(db,a),i=a.input;
 if(i?.confirm!==true||!key(i.requestId)||!int(i.expectedGeneration,0)||!int(i.expectedScheduleVersion,1)||!int(i.expectedRevision,0)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500||!["create","act"].includes(i.operation))fail("invalid_pick_ban_draft");
 const old=await db.prepare("SELECT * FROM match_pick_ban_draft_history WHERE league_id=? AND request_id=?").bind(a.leagueId,i.requestId).first();
 if(old){
  const saved=decode(old,Math.max(now,old.recorded_at));
  const action=saved.actions.at(-1);
  if(old.match_id!==a.matchId||old.schedule_version!==i.expectedScheduleVersion||old.actor_tmid_number!==a.actorTmidNumber||old.expected_generation!==i.expectedGeneration||old.revision!==i.expectedRevision+1||old.reason!==i.reason.trim()||
   (i.operation==="create"?(old.revision!==1||JSON.stringify(normalizePickBanDraft({...i.rules,pool:saved.draft.pool,poolRevision:i.expectedPoolRevision}))!==JSON.stringify(saved.draft)):(old.revision<2||!action||action.side!==i.side||action.action!==i.action||action.mapKey!==i.mapKey)))fail("pick_ban_draft_conflict");
  return {entry:saved,replayed:true,providerWriteAllowed:false,officialMapAssignment:false};
 }
 const view=await readMatchPickBanDraft(db,a,{now});
 if(m.schedule_version!==i.expectedScheduleVersion||view.generation!==i.expectedGeneration||view.stale||i.expectedRevision!==(view.entry?.revision??0))fail("pick_ban_draft_conflict");
 let draft,actions;
 if(i.operation==="create"){
  if(view.entry||!view.currentPool||i.expectedPoolRevision!==view.currentPool.poolRevision||!i.rules||Object.keys(i.rules).some(k=>!["turns","mapCount","appendLastRemaining","opensAt","closesAt"].includes(k)))fail("pick_ban_draft_conflict");
  draft=normalizePickBanDraft({...i.rules,...view.currentPool});actions=[];
  if(draft.opensAt<now||draft.closesAt>m.scheduled_start_at)fail("pick_ban_draft_conflict");
 }else{
  if(!view.entry)fail("pick_ban_draft_conflict");
  draft=view.entry.draft;const history=view.entry.actions;
  const next=applyPickBanDraftAction(draft,history,{expectedRevision:history.length,side:i.side,action:i.action,mapKey:i.mapKey},{now});actions=[...history,next.event];
 }
 try{await db.prepare("INSERT INTO match_pick_ban_draft_history(league_id,match_id,schedule_version,revision,season_id,round_key,request_id,draft_json,actions_json,expected_generation,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.matchId,m.schedule_version,i.expectedRevision+1,m.season_id,m.round_key,i.requestId,JSON.stringify(draft),JSON.stringify(actions),i.expectedGeneration,a.actorTmidNumber,i.reason.trim(),now).run();}
 catch(e){if(String(e.message).includes("pick_ban_draft_conflict")||String(e.message).includes("UNIQUE constraint"))fail("pick_ban_draft_conflict");throw e;}
 const saved=await db.prepare("SELECT * FROM match_pick_ban_draft_history WHERE league_id=? AND request_id=?").bind(a.leagueId,i.requestId).first();
 return {entry:decode(saved,now),replayed:false,providerWriteAllowed:false,officialMapAssignment:false};
}
