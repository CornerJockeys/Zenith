import {authorizeCapabilityRequest} from "./capability-sessions.js";
import {discoverPlayerSessions} from "./session-discovery.js";
import {readScrimParticipantContext} from "./scrim-participant-context.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export const RECORDER_INSTANCE_VERSION="0.0.13";
export const RECORDER_INSTANCE_TTL_SECONDS=30;
const version=RECORDER_INSTANCE_VERSION;
const identifier=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const ready=(room,login)=>room?.status==="ready"&&room.stale===false&&room.serverLogin===login&&Number.isSafeInteger(room.assignmentRevision)&&room.assignmentRevision>0;
export async function resolveRecorderRoom(db,a,login){
 const count=await db.prepare("SELECT COUNT(*) AS n FROM current_session_room_assignments WHERE league_id=? AND state='reported_ready' AND server_login=? COLLATE BINARY").bind(a.leagueId,login).first();
 if(Number(count?.n)!==1)return null;
 const found=await discoverPlayerSessions(db,a,{roomLogin:login});
 if(found.hasMore||found.sessions.length!==1)return null;
 const s=found.sessions[0];
 if(!s.scopeToken||!ready(s.expectedRoom,login))return null;
 if(s.sessionType==="scrims"){
  const c=await readScrimParticipantContext(db,{...a,scrimId:s.sessionId});
  if(c.activationState!=="activation_confirmed"||c.status!=="collecting"||c.scopeToken!==s.scopeToken||!ready(c.expectedRoom,login)||c.expectedRoom.assignmentRevision!==s.expectedRoom.assignmentRevision)return null;
  return c;
 }
 if(s.sessionType!=="matches"||s.status!=="scheduled")return null;
 return {sessionType:s.sessionType,sessionId:s.sessionId,seasonId:s.seasonId,status:s.status,scopeToken:s.scopeToken,scheduleVersion:s.scheduleVersion,division:s.division,roundKey:s.roundKey,expectedRoom:s.expectedRoom,joinAuthorized:false,automaticBindingAllowed:false};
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
  const compatible=v===version,accountMatch=account===null?"unknown":account===actor.tmAccountId?"matches":"mismatch";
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
