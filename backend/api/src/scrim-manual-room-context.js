import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
import {readScrimActivation} from "./scrim-plan-activation.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const login=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const name=x=>typeof x==="string"&&x.length>=1&&x.length<=120&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x);
const fail=x=>{throw Error(x)};
const lookup=(db,l,id)=>db.prepare("SELECT * FROM scrim_manual_room_contexts WHERE league_id=? AND scrim_id=?").bind(l,id).first();
export async function readManualScrimRoom(db,{leagueId,scrimId}){
 const r=await lookup(db,leagueId,scrimId);if(!r)return null;
 // Frozen plan cannot be changed; the association is immutable, even after closure.
 return {provider:"manual",clubId:null,activityId:null,internalRoomId:null,serverLogin:r.server_login,roomName:r.room_name,status:"ready",updatedAt:r.recorded_at,planId:null,scopeToken:r.scope_token,assignmentRevision:1,authority:"reported_only",stale:false};
}
// Called only through the authenticated coordinator route. No provider actions,
// join grant, automatic binding, or competitive credit.
export async function recordManualScrimRoom(db,{leagueId,scrimId,input},{now=Math.floor(Date.now()/1000)}={}){
 if(!key(leagueId)||!key(scrimId)||!input||Object.keys(input).sort().join(",")!=="confirm,roomName,serverLogin"||typeof input.confirm!=="boolean"||!login(input.serverLogin)||!name(input.roomName))fail("invalid_manual_room_context");
 const scope={leagueId,scrimId},f=await readFrozenScrimPlan(db,scope),activation=await readScrimActivation(db,scope);
 const s=await db.prepare("SELECT policy,status FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 if(!s||s.policy!=="development"||!f||activation?.planSha256!==f.sha256)fail("manual_room_context_conflict");
 const result=(status)=>({scrimId,scopeToken:f.sha256,roomName:input.roomName,serverLogin:input.serverLogin,mapUids:f.plan.maps.map(m=>m.uid),status,authority:"reported_only",joinAuthorized:false,automaticBindingAllowed:false,competitiveCreditConfirmed:false});
 const compare=r=>{
  if(r.scope_token!==f.sha256||r.room_name!==input.roomName||r.server_login!==input.serverLogin)fail("manual_room_context_conflict");
  return result("associated");
 };
 const old=await lookup(db,leagueId,scrimId);if(old)return compare(old);
 if(s.status!=="collecting"||await db.prepare("SELECT 1 AS ok FROM scrim_recording_receipts WHERE league_id=? AND scrim_id=? LIMIT 1").bind(leagueId,scrimId).first()||
 await db.prepare("SELECT 1 AS ok FROM current_session_room_assignments WHERE league_id=? AND session_kind='scrim' AND session_id=?").bind(leagueId,scrimId).first())fail("manual_room_context_conflict");
 if(!input.confirm)return result("preview");
 try{await db.prepare("INSERT INTO scrim_manual_room_contexts(league_id,scrim_id,scope_token,room_name,server_login,recorded_at) VALUES(?,?,?,?,?,?)").bind(leagueId,scrimId,f.sha256,input.roomName,input.serverLogin,now).run();}
 catch(e){const existing=await lookup(db,leagueId,scrimId);if(existing)return compare(existing);if(String(e?.message??"").includes("manual_room_context_conflict"))fail("manual_room_context_conflict");throw e;}
 return compare(await lookup(db,leagueId,scrimId));
}
