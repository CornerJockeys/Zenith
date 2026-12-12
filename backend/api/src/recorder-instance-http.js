import {authorizeCapabilityRequest} from "./capability-sessions.js";
import {discoverPlayerSessions} from "./session-discovery.js";
import {readScrimParticipantContext} from "./scrim-participant-context.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export const RECORDER_INSTANCE_VERSION="0.0.13";
export const RECORDER_INSTANCE_TTL_SECONDS=30;
// Preserve released 0.0.13 while allowing the next reviewed Recorder build.
// Do not broaden this to arbitrary patch/minor versions.
const compatibleVersions=new Set([RECORDER_INSTANCE_VERSION,"0.0.14"]);
const identifier=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const ready=(room,login)=>room?.status==="ready"&&room.stale===false&&room.serverLogin===login&&Number.isSafeInteger(room.assignmentRevision)&&room.assignmentRevision>0;
// Automatic match capture is observation-only, not participant discovery or team attribution.
export async function resolveRecorderRoom(db,a,login,{now=Math.floor(Date.now()/1000)}={}){
 if(!identifier(login)||!Number.isSafeInteger(now)||now<=0)return null;
 const approved=await db.prepare("SELECT 1 AS ok FROM recorder_room_whitelist WHERE league_id=? AND server_login=? COLLATE BINARY AND enabled=1").bind(a.leagueId,login).first();
 if(!approved)return null;
 // Count both provider-reported and explicitly associated manual rooms.
 // Refuse ambiguous identities instead of choosing a session by room name alone.
 const counts=await db.prepare(`SELECT
 (SELECT COUNT(*) FROM current_session_room_assignments r
 LEFT JOIN matches m ON r.session_kind='match' AND m.league_id=r.league_id AND m.match_id=r.session_id AND m.season_id=r.season_id
 LEFT JOIN scrim_intake_sessions x ON r.session_kind='scrim' AND x.league_id=r.league_id AND x.scrim_id=r.session_id AND x.season_id=r.season_id
 LEFT JOIN scrim_frozen_plans p ON p.league_id=x.league_id AND p.scrim_id=x.scrim_id
 LEFT JOIN scrim_plan_activations a ON a.league_id=p.league_id AND a.scrim_id=p.scrim_id AND a.plan_sha256=p.plan_sha256
 WHERE r.league_id=? AND r.state='reported_ready' AND r.server_login=? COLLATE BINARY
 AND ((r.session_kind='match' AND m.status='scheduled' AND r.scope_token=CAST(m.schedule_version AS TEXT)
 AND m.scheduled_start_at BETWEEN ? AND ?
 AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id))
 OR (r.session_kind='scrim' AND x.status='collecting' AND r.scope_token=p.plan_sha256 AND a.plan_sha256=p.plan_sha256)))
 +(SELECT COUNT(*) FROM scrim_manual_room_contexts mr
 JOIN scrim_intake_sessions s ON s.league_id=mr.league_id AND s.scrim_id=mr.scrim_id
 JOIN scrim_frozen_plans f ON f.league_id=mr.league_id AND f.scrim_id=mr.scrim_id
 JOIN scrim_plan_activations act ON act.league_id=f.league_id AND act.scrim_id=f.scrim_id AND act.plan_sha256=f.plan_sha256
 JOIN recorder_room_whitelist w ON w.league_id=mr.league_id AND w.server_login=mr.server_login AND w.enabled=1
 WHERE mr.league_id=? AND mr.server_login=? COLLATE BINARY AND s.status='collecting'
 AND mr.scope_token=f.plan_sha256) AS n`).bind(a.leagueId,login,now-3600,now+3600,a.leagueId,login).first();
 if(Number(counts?.n)!==1)return null;
 // Count current eligible assignments, not historical room use. Only current, scheduled,
 // outcome-free matches in the two-hour arming window are eligible for observers.
 const matches=await db.prepare(`SELECT m.match_id,m.season_id,m.status,m.schedule_version,m.division,m.round_key,
 r.revision,r.room_name,r.server_login,r.provider,r.activity_id,r.internal_room_id
 FROM current_session_room_assignments r
 JOIN matches m ON m.league_id=r.league_id AND m.match_id=r.session_id AND m.season_id=r.season_id
 JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id
 WHERE r.league_id=? AND r.session_kind='match' AND r.state='reported_ready'
 AND r.server_login=? COLLATE BINARY AND r.scope_token=CAST(m.schedule_version AS TEXT)
 AND s.status='active' AND (?=0 OR s.season_id='sandbox-weekend')
 AND m.status='scheduled' AND m.scheduled_start_at BETWEEN ? AND ?
 AND NOT EXISTS (SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)
 LIMIT 2`).bind(a.leagueId,login,Number(a.environment==="testing"),now-3600,now+3600).all();
 const rows=matches.results??[];
 if(rows.length>1)return null;
 if(rows.length===1){
  const m=rows[0];
  if(!Number.isSafeInteger(m.schedule_version)||m.schedule_version<=0||!Number.isSafeInteger(m.revision)||m.revision<=0)return null;
  return {sessionType:"matches",sessionId:m.match_id,seasonId:m.season_id,status:m.status,
   scopeToken:String(m.schedule_version),scheduleVersion:m.schedule_version,division:m.division,roundKey:m.round_key,
   expectedRoom:{assignmentRevision:m.revision,status:"ready",stale:false,authority:"reported_only",roomName:m.room_name,serverLogin:m.server_login,provider:m.provider,activityId:m.activity_id,internalRoomId:m.internal_room_id},
   joinAuthorized:false,automaticBindingAllowed:false};
 }
 const found=await discoverPlayerSessions(db,a,{roomLogin:login,kindFilter:"scrims",now});
 if(found.hasMore||found.sessions.length!==1)return null;
 const s=found.sessions[0];
 if(!s.scopeToken||!ready(s.expectedRoom,login))return null;
 if(s.sessionType==="scrims"){
  const c=await readScrimParticipantContext(db,{...a,scrimId:s.sessionId});
  if(c.activationState!=="activation_confirmed"||c.status!=="collecting"||c.scopeToken!==s.scopeToken||!ready(c.expectedRoom,login)||c.expectedRoom.assignmentRevision!==s.expectedRoom.assignmentRevision)return null;
  return c;
 }
 return null;
}
// Device authorization and client-reported compatibility, not executable attestation.
export async function handleRecorderInstance(request,url,env,leagueId){
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 if(url.search)return reply({error:"invalid_instance_query"},400);
 if(!env?.OPS_CONTROL_DB)return reply({error:"instance_unavailable"},503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return reply({error:"recorder_device_required"},403);
 const id=request.headers.get("X-Zenith-Recorder-Instance"),v=request.headers.get("X-Zenith-Recorder-Version");
 const login=request.headers.get("X-Zenith-Observed-Room"),account=request.headers.get("X-Zenith-Observed-Account");
 if(!/^[a-f0-9]{64}$/.test(id??"")||typeof v!=="string"||!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v)||(login!==null&&!identifier(login))||(account!==null&&!identifier(account)))return reply({error:"invalid_instance_observation"},400);
 const actor=auth.session.actor,db=env.OPS_CONTROL_DB;
 const a={leagueId,tmidNumber:actor.tmidNumber,discordUserId:actor.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"};
 try{
  const active=async()=> (await db.prepare("SELECT membership_status FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=? AND tm_account_id=?").bind(leagueId,a.tmidNumber,a.discordUserId,actor.tmAccountId).first())?.membership_status==="active";
  if(!await active())return reply({error:"active_player_required"},403);
  const compatible=compatibleVersions.has(v),accountMatch=account===null?"unknown":account===actor.tmAccountId?"matches":"mismatch";
  let context=null;
  if(compatible&&accountMatch==="matches"&&login){
   context=await resolveRecorderRoom(db,a,login);
   if(JSON.stringify(context)!==JSON.stringify(await resolveRecorderRoom(db,a,login)))return reply({error:"instance_context_changed"},409);
  }
  const fresh=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
  if(!fresh.ok)return fresh.response;
  if(fresh.session.deviceId!==auth.session.deviceId||fresh.session.actor.tmAccountId!==actor.tmAccountId||!await active())return reply({error:"instance_context_changed"},409);
  // Persist only the latest authenticated observation, never raw account, room or instance ID.
  const seenAt=Math.floor(Date.now()/1000);
  const saved=await db.prepare("UPDATE recorder_devices SET instance_checked_at=?,instance_version=?,instance_account_match=? WHERE league_id=? AND device_id=? AND discord_user_id=? AND tmid_number=? AND tm_account_id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM player_records p WHERE p.league_id=recorder_devices.league_id AND p.tmid_number=recorder_devices.tmid_number AND p.discord_user_id=recorder_devices.discord_user_id AND p.tm_account_id=recorder_devices.tm_account_id AND p.membership_status='active')").bind(seenAt,v,accountMatch,leagueId,auth.session.deviceId,a.discordUserId,a.tmidNumber,actor.tmAccountId).run();
  if(Number(saved.meta?.changes??0)!==1)return reply({error:"instance_context_changed"},409);
  return reply({schema:"zenith.recorder-instance.v1",instanceId:id,version:v,compatible,deviceAuthorized:true,accountMatch,observedRoom:login,context,autoCaptureAllowed:context!==null,joinAuthorized:false,competitiveCreditConfirmed:false,validForSeconds:30});
 }catch{return reply({error:"instance_unavailable"},503);}
}
