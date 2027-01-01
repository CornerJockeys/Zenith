import {readManualScrimRoom} from "./scrim-manual-room-context.js";

const login=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const name=x=>typeof x==="string"&&x.length>0&&x.length<=20&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x);
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const reply=(v,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store"}});

// Assign an existing, operator-managed room. The insert and its database
// guards serialize competing claims. A missing room leaves the session waiting.
export async function allocateScrimRoom(db,{leagueId,scrimId},now=Math.floor(Date.now()/1000)){
 if(!key(leagueId)||!key(scrimId)||!Number.isSafeInteger(now)||now<=0)throw Error("invalid_scrim_pool_scope");
 const existing=await readManualScrimRoom(db,{leagueId,scrimId});
 if(existing)return {state:"assigned",room:existing};
 await db.prepare(`INSERT INTO scrim_manual_room_contexts
  (league_id,scrim_id,scope_token,room_name,server_login,recorded_at)
  SELECT s.league_id,s.scrim_id,f.plan_sha256,p.room_name,p.server_login,?
  FROM scrim_intake_sessions s
  JOIN scrim_frozen_plans f ON f.league_id=s.league_id AND f.scrim_id=s.scrim_id
  JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=f.plan_sha256
  JOIN scrim_room_pool p ON p.league_id=s.league_id AND p.enabled=1
  WHERE s.league_id=? AND s.scrim_id=? AND s.status='collecting'
   AND NOT EXISTS(SELECT 1 FROM scrim_manual_room_contexts m WHERE m.league_id=s.league_id AND m.scrim_id=s.scrim_id)
   AND NOT EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions t
    ON t.league_id=m.league_id AND t.scrim_id=m.scrim_id
    WHERE m.league_id=p.league_id AND m.server_login=p.server_login AND t.status='collecting')
   AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments r
    WHERE r.league_id=p.league_id AND r.server_login=p.server_login AND r.state<>'closed')
   AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments r
    WHERE r.league_id=s.league_id AND r.session_kind='scrim' AND r.session_id=s.scrim_id)
   AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id)
  ORDER BY p.server_login LIMIT 1`).bind(now,leagueId,scrimId).run();
 const room=await readManualScrimRoom(db,{leagueId,scrimId});
 return room?{state:"assigned",room}:{state:"waiting",room:null};
}

export async function readScrimRoomPool(db,leagueId){
 const rows=(await db.prepare(`SELECT p.server_login,p.room_name,p.enabled,p.updated_at,m.scrim_id,
 (SELECT r.session_id FROM current_session_room_assignments r WHERE r.league_id=p.league_id
 AND r.server_login=p.server_login AND r.state<>'closed' LIMIT 1) AS provider_session_id,
 (SELECT r.session_kind FROM current_session_room_assignments r WHERE r.league_id=p.league_id
 AND r.server_login=p.server_login AND r.state<>'closed' LIMIT 1) AS provider_session_kind
 FROM scrim_room_pool p LEFT JOIN scrim_manual_room_contexts m
 ON m.league_id=p.league_id AND m.server_login=p.server_login
 AND EXISTS(SELECT 1 FROM scrim_intake_sessions s WHERE s.league_id=m.league_id AND s.scrim_id=m.scrim_id AND s.status='collecting')
 WHERE p.league_id=? ORDER BY p.server_login`).bind(leagueId).all()).results??[];
 return rows.map(r=>({serverLogin:r.server_login,roomName:r.room_name,enabled:!!r.enabled,updatedAt:r.updated_at,scrimId:r.scrim_id??null,
  reservation:r.scrim_id?{kind:"scrim",sessionId:r.scrim_id}:r.provider_session_id?{kind:r.provider_session_kind,sessionId:r.provider_session_id}:null}));
}

// Called only after the Activity league-admin authorization check.
export async function handleScrimRoomPoolAdmin(request,db,leagueId,actorTmidNumber){
 if(request.method==="GET")return reply({rooms:await readScrimRoomPool(db,leagueId)});
 if(request.method!=="PUT")return reply({error:"method_not_allowed"},405);
 try{
  if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return reply({error:"invalid_room_pool_edit"},400);
  const reader=request.body?.getReader();if(!reader)return reply({error:"invalid_room_pool_edit"},400);
  let size=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2048){await reader.cancel();return reply({error:"invalid_room_pool_edit"},400);}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  const v=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if(!v||Object.keys(v).sort().join(",")!=="enabled,roomName,serverLogin"||!login(v.serverLogin)||!name(v.roomName)||typeof v.enabled!=="boolean")return reply({error:"invalid_room_pool_edit"},400);
  const now=Math.floor(Date.now()/1000);
  await db.batch([
   db.prepare(`INSERT INTO scrim_room_pool(league_id,server_login,room_name,enabled,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(league_id,server_login) DO UPDATE SET room_name=excluded.room_name,enabled=excluded.enabled,updated_at=excluded.updated_at`)
    .bind(leagueId,v.serverLogin,v.roomName,Number(v.enabled),now),
   db.prepare("INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) VALUES(?,?,?,?,?,'activity',?,?,?)")
    .bind(crypto.randomUUID(),leagueId,"admin.scrim_room_pool.changed",now,actorTmidNumber,JSON.stringify(v),JSON.stringify({status:"ok"}),now)
  ]);
  return reply({rooms:await readScrimRoomPool(db,leagueId)});
 }catch{return reply({error:"room_pool_unavailable"},503);}
}
