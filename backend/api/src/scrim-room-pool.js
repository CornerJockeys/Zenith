import {readManualScrimRoom} from "./scrim-manual-room-context.js";

const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const login=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const name=x=>typeof x==="string"&&x.length>0&&x.length<=120&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x);
const validMaps=v=>Array.isArray(v)&&v.length===3&&v.every(m=>m&&typeof m==='object'&&!Array.isArray(m)&&
 Object.keys(m).sort().join(',')==='name,uid'&&typeof m.uid==='string'&&m.uid.length>0&&m.uid.length<=120&&m.uid.trim()===m.uid&&
 !/[\u0000-\u0020\u007f]/.test(m.uid)&&typeof m.name==='string'&&m.name.length>0&&m.name.length<=160&&
 m.name.trim()===m.name&&!/[\u0000-\u001f\u007f]/.test(m.name))&&new Set(v.map(m=>m.uid)).size===3;
export async function readScrimRoomMapSnapshot(db,{leagueId,scrimId}){
 const row=await db.prepare("SELECT maps_json FROM scrim_room_map_snapshots WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 return row?JSON.parse(row.maps_json):null;
}
const reply=(v,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store"}});

// Rank available rooms by the number of players who used them in their last
// three assigned scrims, then by recency. The immutable room association is
// also the durable per-player history. A room remains occupied until closure.
export async function allocateScrimRoom(db,{leagueId,scrimId},now=Math.floor(Date.now()/1000)){
 if(!key(leagueId)||!key(scrimId)||!Number.isSafeInteger(now)||now<=0)throw Error("invalid_scrim_pool_scope");
 const lookup=()=>readManualScrimRoom(db,{leagueId,scrimId});
 const existing=await lookup();if(existing)return {state:"assigned",room:existing};
 try{
  await db.prepare(`WITH history AS (
   SELECT p.tmid_number,m.server_login,
    ROW_NUMBER() OVER(PARTITION BY p.tmid_number ORDER BY m.recorded_at DESC,m.scrim_id DESC) AS age
   FROM scrim_intake_participants p JOIN scrim_manual_room_contexts m
    ON m.league_id=p.league_id AND m.scrim_id=p.scrim_id
   WHERE p.league_id=? AND p.scrim_id<>? AND p.tmid_number IN (
    SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=?)
  ), candidates AS (
   SELECT p.server_login,p.room_name,
    (SELECT count(*) FROM history h WHERE h.server_login=p.server_login AND h.age<=3) AS repeats,
    (SELECT count(*) FROM history h WHERE h.server_login=p.server_login AND h.age=1) AS recent,
    (SELECT count(*) FROM history h WHERE h.server_login=p.server_login AND h.age=2) AS second
   FROM scrim_room_pool p WHERE p.league_id=? AND p.enabled=1
    AND NOT EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s
     ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
     WHERE m.league_id=p.league_id AND m.server_login=p.server_login AND s.status='collecting')
    AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments r
     WHERE r.league_id=p.league_id AND r.server_login=p.server_login AND r.state<>'closed')
  )
  INSERT INTO scrim_manual_room_contexts(league_id,scrim_id,scope_token,room_name,server_login,recorded_at)
  SELECT s.league_id,s.scrim_id,f.plan_sha256,c.room_name,c.server_login,?
  FROM scrim_intake_sessions s JOIN scrim_frozen_plans f ON f.league_id=s.league_id AND f.scrim_id=s.scrim_id
  JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=f.plan_sha256
  CROSS JOIN candidates c
  WHERE s.league_id=? AND s.scrim_id=? AND s.status='collecting' AND s.queue_key='pilot' AND s.policy='development'
   AND json_extract(f.plan_json,'$.roomPolicy.kind')='room-rotation-v1'
   AND NOT EXISTS(SELECT 1 FROM scrim_manual_room_contexts m WHERE m.league_id=s.league_id AND m.scrim_id=s.scrim_id)
   AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=s.league_id AND r.session_kind='scrim' AND r.session_id=s.scrim_id)
   AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id)
  ORDER BY c.repeats,c.recent,c.second,c.server_login LIMIT 1`)
  .bind(leagueId,scrimId,leagueId,scrimId,leagueId,now,leagueId,scrimId).run();
 }catch(e){const concurrent=await lookup();if(concurrent)return {state:"assigned",room:concurrent};throw e;}
 const room=await lookup();return room?{state:"assigned",room}:{state:"waiting",room:null};
}
export async function readScrimRoomPool(db,leagueId){
 const rows=(await db.prepare(`SELECT p.server_login,p.room_name,p.enabled,p.updated_at,p.maps_json,
  (SELECT m.scrim_id FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s
   ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
   WHERE m.league_id=p.league_id AND m.server_login=p.server_login AND s.status='collecting' LIMIT 1) AS scrim_id
  FROM scrim_room_pool p WHERE p.league_id=? ORDER BY p.server_login`).bind(leagueId).all()).results??[];
 return rows.map(r=>({serverLogin:r.server_login,roomName:r.room_name,enabled:!!r.enabled,updatedAt:r.updated_at,scrimId:r.scrim_id??null,maps:r.maps_json?JSON.parse(r.maps_json):null}));
}
// Caller must authenticate a fresh league admin before invoking this handler.
export async function handleScrimRoomPoolAdmin(request,db,leagueId,actorTmidNumber){
 if(request.method==="GET")return reply({rooms:await readScrimRoomPool(db,leagueId)});
 if(request.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{
  if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return reply({error:"invalid_room_pool_edit"},400);
  const reader=request.body?.getReader();if(!reader)return reply({error:"invalid_room_pool_edit"},400);
  let size=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return reply({error:"invalid_room_pool_edit"},400);}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  let v;try{v=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{return reply({error:"invalid_room_pool_edit"},400);}
  if(!v||typeof v!=="object"||Array.isArray(v)||
   !["enabled,roomName,serverLogin","enabled,maps,roomName,serverLogin"].includes(Object.keys(v).sort().join(','))||
   !login(v.serverLogin)||!name(v.roomName)||typeof v.enabled!=="boolean"||
   Object.hasOwn(v,"maps")&&v.maps!==null&&!validMaps(v.maps))return reply({error:"invalid_room_pool_edit"},400);
  const now=Math.floor(Date.now()/1000);
  await db.batch([
   db.prepare(`INSERT INTO scrim_room_pool(league_id,server_login,room_name,enabled,updated_at,maps_json) VALUES(?,?,?,?,?,?)
    ON CONFLICT(league_id,server_login) DO UPDATE SET room_name=excluded.room_name,enabled=excluded.enabled,updated_at=excluded.updated_at,
    maps_json=CASE WHEN ?=1 THEN excluded.maps_json ELSE scrim_room_pool.maps_json END`)
    .bind(leagueId,v.serverLogin,v.roomName,Number(v.enabled),now,v.maps==null?null:JSON.stringify(v.maps),Number(Object.hasOwn(v,"maps"))),
   db.prepare("INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) VALUES(?,?,?,?,?,'activity',?,?,?)")
    .bind(crypto.randomUUID(),leagueId,"admin.scrim_room_pool.changed",now,actorTmidNumber,JSON.stringify(v),JSON.stringify({status:"ok"}),now)
  ]);
  return reply({rooms:await readScrimRoomPool(db,leagueId)});
 }catch{return reply({error:"room_pool_unavailable"},503);}
}
