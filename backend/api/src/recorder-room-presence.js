import {authorizeCapabilityRequest} from "./capability-sessions.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const login=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const uid=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,128}$/.test(x);
const name=x=>typeof x==="string"&&x.length>0&&x.length<=120&&x.trim()===x&&!/[\u0000-\u001f\u007f]/.test(x);
const nowSeconds=()=>Math.floor(Date.now()/1000);
const rows=async(db,q,...args)=>(await db.prepare(q).bind(...args).all()).results??[];
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys;
export async function readRecorderWhitelist(db,leagueId){
 const [rooms,maps]=await Promise.all([
 rows(db,"SELECT server_login AS serverLogin,room_name AS roomName FROM recorder_room_whitelist WHERE league_id=? AND enabled=1 ORDER BY server_login LIMIT 129",leagueId),
 rows(db,"SELECT m.map_uid AS mapUid,m.name FROM recorder_map_whitelist w JOIN league_maps m ON m.league_id=w.league_id AND m.map_id=w.map_id WHERE w.league_id=? AND w.enabled=1 AND m.status='active' ORDER BY m.map_uid LIMIT 513",leagueId)]);
 if(rooms.length>128||maps.length>512||rooms.some(r=>!login(r.serverLogin)||!name(r.roomName))||maps.some(m=>!uid(m.mapUid)))throw Error("recorder_config_invalid");
 return {schema:"zenith.recorder-whitelist.v1",refreshSeconds:300,rooms,maps};
}
async function body(request){
 if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))throw Error("invalid_request");
 const reader=request.body?.getReader();if(!reader)throw Error("invalid_request");
 const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error("invalid_request");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{throw Error("invalid_request");}
}
// Existing admin authorization is enforced at Activity router. One explicit edit at a time.
export async function handleRecorderWhitelistAdmin(request,db,leagueId,actorTmidNumber){
 if(request.method==="GET")return reply(await readRecorderWhitelist(db,leagueId));
 if(request.method!=="PUT")return reply({error:"method_not_allowed"},405);
 try{
 const v=await body(request),now=nowSeconds();let statement;
 if(exact(v,"enabled,kind,roomName,serverLogin")&&v.kind==="room"&&login(v.serverLogin)&&name(v.roomName)&&typeof v.enabled==="boolean"){
 const count=await db.prepare("SELECT COUNT(*) AS n FROM recorder_room_whitelist WHERE league_id=? AND enabled=1 AND server_login<>?").bind(leagueId,v.serverLogin).first();
 if(v.enabled&&Number(count.n)>=128)return reply({error:"room_limit"},409);
 statement=db.prepare("INSERT INTO recorder_room_whitelist VALUES(?,?,?,?,?) ON CONFLICT(league_id,server_login) DO UPDATE SET room_name=excluded.room_name,enabled=excluded.enabled,updated_at=excluded.updated_at").bind(leagueId,v.serverLogin,v.roomName,Number(v.enabled),now);
 }else if(exact(v,"enabled,kind,mapId")&&v.kind==="map"&&uid(v.mapId)&&typeof v.enabled==="boolean"){
 const m=await db.prepare("SELECT map_uid,status FROM league_maps WHERE league_id=? AND map_id=?").bind(leagueId,v.mapId).first();
 if(!m||v.enabled&&(m.status!=="active"||!uid(m.map_uid)))return reply({error:"map_not_available"},409);
 const count=await db.prepare("SELECT COUNT(*) AS n FROM recorder_map_whitelist WHERE league_id=? AND enabled=1 AND map_id<>?").bind(leagueId,v.mapId).first();
 if(v.enabled&&Number(count.n)>=512)return reply({error:"map_limit"},409);
 statement=db.prepare("INSERT INTO recorder_map_whitelist VALUES(?,?,?) ON CONFLICT(league_id,map_id) DO UPDATE SET enabled=excluded.enabled").bind(leagueId,v.mapId,Number(v.enabled));
 }else return reply({error:"invalid_whitelist_edit"},400);
 await db.batch([statement,db.prepare("INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) VALUES(?,?,?,?,?,'activity',?,?,?)").bind(crypto.randomUUID(),leagueId,"admin.recorder_whitelist.changed",now,actorTmidNumber,JSON.stringify(v),JSON.stringify({status:"ok"}),now)]);
 return reply(await readRecorderWhitelist(db,leagueId));
 }catch(e){return reply({error:e.message==="invalid_request"?"invalid_request":"recorder_config_unavailable"},e.message==="invalid_request"?400:503);}
}
async function authenticate(request,env,leagueId){
 const a=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!a.ok)return a;
 if(a.session.source!=="recorder"||!a.session.deviceId)return {ok:false,response:reply({error:"recorder_device_required"},403)};
 const p=a.session.actor;
 const r=await env.OPS_CONTROL_DB.prepare("SELECT membership_status FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=? AND tm_account_id=?").bind(leagueId,p.tmidNumber,p.discordUserId,p.tmAccountId).first();
 return r?.membership_status==="active"?a:{ok:false,response:reply({error:"active_player_required"},403)};
}
export async function handleRecorderWhitelist(request,url,env,leagueId){
 if(url.search)return reply({error:"invalid_request"},400);
 const a=await authenticate(request,env,leagueId);if(!a.ok)return a.response;
 return reply(await readRecorderWhitelist(env.OPS_CONTROL_DB,leagueId));
}
export async function handleRecorderPresence(request,url,env,leagueId){
 if(url.search)return reply({error:"invalid_request"},400);
 const a=await authenticate(request,env,leagueId);if(!a.ok)return a.response;
 let v;try{v=await body(request);}catch{return reply({error:"invalid_request"},400);}
 const db=env.OPS_CONTROL_DB,device=a.session.deviceId,p=a.session.actor,now=nowSeconds();
 if(exact(v,"roomLogin")&&v.roomLogin===null){
 await db.prepare("DELETE FROM recorder_room_presence WHERE league_id=? AND device_id=?").bind(leagueId,device).run();
 return reply({schema:"zenith.recorder-presence.v1",status:"cleared"});
 }
 if(!exact(v,"mapUid,observedAccount,observedAccounts,recording,roomLogin")||!login(v.roomLogin)||!(v.mapUid===null||uid(v.mapUid))||typeof v.recording!=="boolean"||!login(v.observedAccount)||!(v.observedAccounts===null||Array.isArray(v.observedAccounts)&&v.observedAccounts.length<=128&&v.observedAccounts.every(login)))return reply({error:"invalid_presence"},400);
 if(v.observedAccount!==p.tmAccountId)return reply({error:"account_mismatch"},403);
 const accounts=v.observedAccounts===null?null:JSON.stringify([...new Set(v.observedAccounts)].sort());
 // Guard the write against changed identity, revocation or whitelist removal.
 const saved=await db.prepare(`INSERT INTO recorder_room_presence(league_id,device_id,tmid_number,server_login,map_uid,recording,observed_accounts_json,seen_at)
 SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM recorder_room_whitelist WHERE league_id=? AND server_login=? AND enabled=1)
 AND EXISTS(SELECT 1 FROM recorder_devices d JOIN player_records p ON p.league_id=d.league_id AND p.tmid_number=d.tmid_number WHERE d.league_id=? AND d.device_id=? AND d.revoked_at IS NULL AND d.tm_account_id=? AND p.tm_account_id=d.tm_account_id AND p.discord_user_id=d.discord_user_id AND p.membership_status='active')
 ON CONFLICT(league_id,device_id) DO UPDATE SET tmid_number=excluded.tmid_number,server_login=excluded.server_login,map_uid=excluded.map_uid,recording=excluded.recording,observed_accounts_json=excluded.observed_accounts_json,seen_at=excluded.seen_at`).bind(leagueId,device,p.tmidNumber,v.roomLogin,v.mapUid,Number(v.recording),accounts,now,leagueId,v.roomLogin,leagueId,device,p.tmAccountId).run();
 if(Number(saved.meta?.changes??0)!==1)return reply({error:"presence_not_authorized"},403);
 return reply({schema:"zenith.recorder-presence.v1",status:"reported",seenAt:now});
}
// Read contract: only authenticated admin/coordinator consumers may request it.
// No raw account identifiers, device IDs or credentials in output.
export async function readRecorderRoomAvailability(db,leagueId,{staff=false,now=nowSeconds()}={}){
 const config=await readRecorderWhitelist(db,leagueId);
 const observations=await rows(db,`SELECT o.*,p.tm_account_id FROM recorder_room_presence o JOIN recorder_devices d ON d.league_id=o.league_id AND d.device_id=o.device_id JOIN player_records p ON p.league_id=d.league_id AND p.tmid_number=d.tmid_number WHERE o.league_id=? AND o.seen_at>=? AND d.revoked_at IS NULL AND p.membership_status='active' AND p.tm_account_id=d.tm_account_id AND p.discord_user_id=d.discord_user_id AND o.tmid_number=d.tmid_number`,leagueId,now-600);
 // A provider reported_ready assignment is not an active reservation after
 // the owning session closes, changes scope or receives an official result.
 const reservations=await rows(db,`SELECT m.server_login,m.scrim_id AS session_id,'scrim' AS session_kind
 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
 WHERE m.league_id=? AND s.status='collecting'
 UNION ALL
 SELECT r.server_login,r.session_id,r.session_kind FROM current_session_room_assignments r
 LEFT JOIN scrim_intake_sessions s ON r.session_kind='scrim' AND s.league_id=r.league_id AND s.scrim_id=r.session_id
 LEFT JOIN scrim_frozen_plans f ON r.session_kind='scrim' AND f.league_id=r.league_id AND f.scrim_id=r.session_id
 LEFT JOIN scrim_plan_activations a ON r.session_kind='scrim' AND a.league_id=r.league_id AND a.scrim_id=r.session_id
 LEFT JOIN matches m ON r.session_kind='match' AND m.league_id=r.league_id AND m.match_id=r.session_id
 WHERE r.league_id=? AND r.state='reported_ready' AND r.server_login IS NOT NULL AND
 ((r.session_kind='scrim' AND s.status='collecting' AND f.plan_sha256=r.scope_token AND a.plan_sha256=f.plan_sha256)
 OR (r.session_kind='match' AND m.status='scheduled' AND CAST(m.schedule_version AS TEXT)=r.scope_token
 AND NOT EXISTS (SELECT 1 FROM match_outcome_events o WHERE o.league_id=r.league_id AND o.match_id=r.session_id)))`,leagueId,leagueId);
 const rooms=[];
 for(const room of config.rooms){
 const reports=observations.filter(o=>o.server_login===room.serverLogin),fresh=reports.filter(o=>now-o.seen_at<=360);
 const assigned=reservations.filter(r=>r.server_login===room.serverLogin);
 const result={...room,reserved:assigned.length>0,occupancy:fresh.length?"observed_occupied":"unknown",freshness:fresh.length?"fresh":reports.length?"stale":"unknown",lastSeenAt:reports.length?Math.max(...reports.map(o=>o.seen_at)):null,activeRecorders:new Set(fresh.filter(o=>o.recording).map(o=>o.tmid_number)).size,reportingPlayers:new Set(fresh.map(o=>o.tmid_number)).size};
 if(staff){
 const observed=new Set(fresh.flatMap(o=>[o.tm_account_id,...(o.observed_accounts_json?JSON.parse(o.observed_accounts_json):[])]));
 const known=await rows(db,"SELECT tmid_number,tm_account_id FROM player_records WHERE league_id=?",leagueId);
 const assignedPlayers=assigned.length===1&&assigned[0].session_kind==='scrim'?await rows(db,"SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=?",leagueId,assigned[0].session_id):[];
 const ids=known.filter(p=>observed.has(p.tm_account_id)).map(p=>p.tmid_number);
 result.observedPlayerTmids=ids;result.unlinkedObservedCount=observed.size-known.filter(p=>observed.has(p.tm_account_id)).length;result.sessionIds=assigned.map(r=>r.session_id);
 result.unexpectedPlayerTmids=assignedPlayers.length?ids.filter(id=>!assignedPlayers.some(p=>p.tmid_number===id)):null;
 result.observationComplete=false;
 }
 rooms.push(result);
 }
 return {schema:"zenith.recorder-room-availability.v1",asOf:now,rooms};
}

// Latest observations are not historical records. Hourly physical pruning
// is separate from the immediate ten-minute expiry already applied by readers.
export async function pruneRecorderRoomPresence(db,leagueId,now=nowSeconds()){
 if(!db)return 0;
 const result=await db.prepare("DELETE FROM recorder_room_presence WHERE league_id=? AND seen_at<?").bind(leagueId,now-600).run();
 return Number(result.meta?.changes??0);
}
