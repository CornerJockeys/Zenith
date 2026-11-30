import {readExpectedMatchRoom} from "./match-evidence-identity.js";
import {readScrimParticipantContext} from "./scrim-participant-context.js";
import {authorizeCapabilityRequest} from "./capability-sessions.js";

const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export async function handleRecorderContext(request,url,env,leagueId){
 const route=url.pathname.match(/^\/v1\/recorder\/(matches|scrims)\/([A-Za-z0-9._:-]{1,120})\/context$/);
 if(!route)return reply({error:"recorder_route_not_found"},404);
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 const db=env?.OPS_CONTROL_DB;if(!db)return reply({error:"recorder_context_unavailable"},503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return reply({error:"recorder_device_required"},403);
 if(url.search)return reply({error:"invalid_context_query"},400);
 const actor=auth.session.actor;
 try{
  const identity=()=>db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(leagueId,actor.tmidNumber,actor.discordUserId).first();
  if(!await identity())return reply({error:"registered_player_required"},403);
  const [,kind,id]=route;
  const testing=env.ZENITH_COMPETITION_ENVIRONMENT==="testing";
  const read=async()=>{
   if(kind==="matches"){
    const row=await db.prepare("SELECT season_id,status,schedule_version,round_key,division,manual_room_number FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,id).first();
    if(!row||(testing&&row.season_id!=="sandbox-weekend"))return null;
    return {sessionType:kind,sessionId:id,seasonId:row.season_id,status:row.status,scheduleVersion:Number(row.schedule_version),scopeToken:String(row.schedule_version),roundKey:row.round_key,division:row.division,manualRoomNumber:row.manual_room_number??null,expectedRoom:await readExpectedMatchRoom(db,leagueId,id)};
   }
   return readScrimParticipantContext(db,{leagueId,scrimId:id,tmidNumber:actor.tmidNumber,discordUserId:actor.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"});
  };
  const g=await generation(db,leagueId),view=await read();
  if(!view)return reply({error:"session_not_found"},404);
  if(JSON.stringify(view)!==JSON.stringify(await read())||g!==await generation(db,leagueId)||!await identity())return reply({error:"recorder_context_changed"},409);
  const fresh=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
  if(!fresh.ok)return fresh.response;
  // Preserve expected historical room facts for evidence; never imply admission
  // or automatic binding from this response, even when a room is reported ready.
  return reply({...view,joinAuthorized:false,automaticBindingAllowed:false});
 }catch(e){
  if(e.message==="scrim_context_not_found")return reply({error:"session_not_found"},404);
  if(e.message==="scrim_context_changed")return reply({error:"recorder_context_changed"},409);
  return reply({error:"recorder_context_unavailable"},503);
 }
}
