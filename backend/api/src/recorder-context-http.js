import {authorizeCapabilityRequest} from "./capability-sessions.js";

const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function handleRecorderContext(request,url,env,leagueId){
 const route=url.pathname.match(/^\/v1\/recorder\/(matches|scrims)\/([A-Za-z0-9._:-]{1,120})\/context$/);
 if(!route)return reply({error:"recorder_route_not_found"},404);
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 const db=env?.OPS_CONTROL_DB;if(!db)return reply({error:"recorder_context_unavailable"},503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return reply({error:"recorder_device_required"},403);
 const actor=auth.session.actor;
 try{
  const player=await db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(leagueId,actor.tmidNumber,actor.discordUserId).first();
  if(!player)return reply({error:"registered_player_required"},403);
  const [,kind,id]=route;
  const testing=env.ZENITH_COMPETITION_ENVIRONMENT==="testing";
  if(kind==="matches"){
   const row=await db.prepare("SELECT m.season_id,m.status,m.schedule_version,m.round_key,m.division,m.manual_room_number,a.provider,a.activity_id,a.internal_room_id,a.expected_server_login,a.expected_room_name,a.status AS assignment_status,a.updated_at AS assignment_updated_at FROM matches m LEFT JOIN match_room_assignments a ON a.league_id=m.league_id AND a.match_id=m.match_id WHERE m.league_id=? AND m.match_id=?").bind(leagueId,id).first();
   if(!row||(testing&&row.season_id!=="sandbox-weekend"))return reply({error:"session_not_found"},404);
   // Planned/failed/closed assignments are evidence of assignment state, not a ready-room promise.
   return reply({sessionType:"matches",sessionId:id,seasonId:row.season_id,status:row.status,scheduleVersion:Number(row.schedule_version),roundKey:row.round_key,division:row.division,manualRoomNumber:row.manual_room_number??null,expectedRoom:row.assignment_status?{provider:row.provider??null,activityId:row.activity_id??null,internalRoomId:row.internal_room_id??null,serverLogin:row.expected_server_login??null,roomName:row.expected_room_name??null,status:row.assignment_status,updatedAt:Number(row.assignment_updated_at)}:null});
  }
  const row=await db.prepare("SELECT s.season_id,s.status FROM scrim_intake_sessions s JOIN scrim_intake_participants p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id WHERE s.league_id=? AND s.scrim_id=? AND p.tmid_number=?").bind(leagueId,id,actor.tmidNumber).first();
  if(!row||(testing&&row.season_id!=="sandbox-weekend"))return reply({error:"session_not_found"},404);
  return reply({sessionType:"scrims",sessionId:id,seasonId:row.season_id,status:row.status,expectedRoom:null});
 }catch{return reply({error:"recorder_context_unavailable"},503);}
}
