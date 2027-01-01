import {readFfaConfig} from "./testing/scrim-ffa-config.js";
import {getLeagueSetting} from "./league-config.js";
import {readRecorderRoomAvailability} from "./recorder-room-presence.js";
import {allocateScrimRoom} from "./scrim-room-pool.js";
import {readFrozenScrimPlan,isRoomRotationPlan} from "./scrim-frozen-plan.js";
import {recordManualScrimRoom} from "./scrim-manual-room-context.js";
import {readPlayerEconomySummary} from "./scrim-player-economy.js";
import {readPlayerScrimCard} from "./scrim-player-card.js";
import {readPlayerScrimHistory} from "./scrim-player-history.js";
import {handleManualScrimUpload,readCoordinatorScrimReceipt} from "./scrim-manual-intake-http.js";
import {readScrimParticipantContext} from "./scrim-participant-context.js";
import {readRoomInterruptionAuthorization} from "./room-interruption-authorization.js";
import {readRoomAssignmentHistory,recordRoomAssignment,deliverCoordinatorRoomAssignment} from "./room-assignment-history.js";
import {confirmScrimActivation} from "./scrim-plan-activation.js";
import {cancelFrozenScrimPlan} from "./scrim-plan-cancellation.js";
import {resolveScrimIdentity,checkScrimAdmission} from "./scrim-admission.js";
import {registerScrimSession,closeScrimSessionWithRoomFence} from "./scrim-session-coordinator.js";
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function handleScrimCoordinator(request,url,env,leagueId){
 const route=url.pathname.match(/^\/v1\/internal\/scrim-intake\/([A-Za-z0-9._:-]{1,120})\/(register|close|resolve|check|operational-state|ffa-config|cancel|activate|room-read|room-report|room-sync|manual-room|room-interruption-authorization|participant-context|manual-recording|receipt-status|history|card|economy|room-availability)$/);
 if(!route||request.method!=="POST")return reply({error:"not_found"},404);
 const expected=env.SCRIM_COORDINATOR_TOKEN;
 if(typeof expected!=="string"||expected.length<32||!env.OPS_CONTROL_DB)return reply({error:"coordinator_unavailable"},503);
 const supplied=request.headers.get("authorization")??"";
 const a=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(supplied));
 const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("Bearer "+expected));
 let diff=0;for(let i=0;i<32;i++)diff|=new Uint8Array(a)[i]^new Uint8Array(b)[i];
 if(diff)return reply({error:"unauthorized"},401);
 if(route[2]==="manual-recording")return handleManualScrimUpload(request,url,env,leagueId,route[1]);
 let body;
 try{
 const reader=request.body?.getReader();if(!reader)throw Error();
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();throw Error();}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(!body||typeof body!=="object"||Array.isArray(body))throw Error();
 }catch{return reply({error:"invalid_request"},400);}
 try{
 if(route[2]==="ffa-config"){
  if(route[1]!=="admission"||url.search||Object.keys(body).length)return reply({error:"invalid_request"},400);
  if(env.ZENITH_COMPETITION_ENVIRONMENT!=="testing"||env.TEST_SCRIM_FFA_ENABLED!=="true")return reply({error:"scrim_ffa_not_enabled"},403);
  const config=await readFfaConfig(env.OPS_CONTROL_DB,leagueId);
  if(!config.effective)return reply({error:"scrim_ffa_config_unavailable"},409);
  return reply({schema:"zenith.scrim-ffa-runtime.v1",environment:"testing",leagueId,seasonId:config.seasonId,queueKey:config.queueKey,revision:config.effective.revision,maps:config.effective.maps});
 }
 if(route[2]==="operational-state"){
  if(route[1]!=="admission"||url.search||Object.keys(body).length)return reply({error:"invalid_request"},400);
  const state=await getLeagueSetting(env.OPS_CONTROL_DB,leagueId,"scrim.operational_state");
  return reply({schema:"zenith.scrim-operational-state.v1",leagueId,state:["enabled","paused"].includes(state)?state:"disabled",asOf:Math.floor(Date.now()/1000)});
 }
 if(route[2]==="room-availability"){
  if(route[1]!=="participant"||url.search||Object.keys(body).length)return reply({error:"invalid_request"},400);
  return reply(await readRecorderRoomAvailability(env.OPS_CONTROL_DB,leagueId));
 }
 if(route[2]==="economy"){
  if(route[1]!=="participant")return reply({error:"not_found"},404);
  if(url.search||Object.keys(body).sort().join(",")!=="discordUserId,division,seasonId,tmidNumber")return reply({error:"invalid_player_economy_scope"},400);
  return reply(await readPlayerEconomySummary(env.OPS_CONTROL_DB,{leagueId,seasonId:body.seasonId,division:body.division,tmidNumber:body.tmidNumber,discordUserId:body.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"}));
 }
 if(route[2]==="card"){
  if(url.search||Object.keys(body).sort().join(",")!=="discordUserId,tmidNumber")return reply({error:"invalid_scrim_card_scope"},400);
  return reply(await readPlayerScrimCard(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,scrimId:route[1],tmidNumber:body.tmidNumber,discordUserId:body.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"}));
 }
 if(route[2]==="history"){
  if(route[1]!=="participant")return reply({error:"not_found"},404);
  if(url.search||Object.keys(body).sort().join(",")!=="cursor,discordUserId,tmidNumber")return reply({error:"invalid_scrim_history_scope"},400);
  return reply(await readPlayerScrimHistory(env.OPS_CONTROL_DB,{leagueId,tmidNumber:body.tmidNumber,discordUserId:body.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"},{cursor:body.cursor}));
 }
 if(route[2]==="receipt-status")return readCoordinatorScrimReceipt(url,env,leagueId,route[1],body);
 if(route[2]==="resolve"){
  if(route[1]!=="identity")return reply({error:"not_found"},404);
  const player=await resolveScrimIdentity(env.OPS_CONTROL_DB,{leagueId,discordUserId:body.discordUserId});
  return player?reply(player):reply({error:"player_not_found"},404);
 }
 if(route[2]==="check"){
  if(route[1]!=="admission")return reply({error:"not_found"},404);
  return reply(await checkScrimAdmission(env.OPS_CONTROL_DB,{leagueId,seasonId:body.seasonId,queueKey:body.queueKey,participants:body.participants}));
 }
 if(route[2]==="participant-context"){
  if(Object.keys(body).sort().join(",")!=="discordUserId,tmidNumber")return reply({error:"invalid_scrim_context_scope"},400);
  return reply(await readScrimParticipantContext(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],tmidNumber:body.tmidNumber,discordUserId:body.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"}));
 }
 if(route[2]==="manual-room"&&isRoomRotationPlan((await readFrozenScrimPlan(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1]}))?.plan))return reply({error:"manual_room_context_conflict"},409);
 if(route[2]==="manual-room")return reply(await recordManualScrimRoom(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],input:body}));
 if(route[2]==="room-interruption-authorization")return reply(await readRoomInterruptionAuthorization(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],requestId:body.requestId,coordinatorAuthenticated:true}));
 if(route[2]==="room-read"||route[2]==="room-report"||route[2]==="room-sync"){
  const args={leagueId,sessionKind:"scrim",sessionId:route[1],coordinatorAuthenticated:true};
  return reply(route[2]==="room-read"?await readRoomAssignmentHistory(env.OPS_CONTROL_DB,args):route[2]==="room-sync"?await deliverCoordinatorRoomAssignment(env.OPS_CONTROL_DB,{...args,input:body}):await recordRoomAssignment(env.OPS_CONTROL_DB,{...args,input:body}));
 }
 if(route[2]==="activate"){
  const scope={leagueId,scrimId:route[1]};
  const activation=await confirmScrimActivation(env.OPS_CONTROL_DB,{...scope,planSha256:body.planSha256,startedAt:body.startedAt});
  const frozen=await readFrozenScrimPlan(env.OPS_CONTROL_DB,scope);
  if(isRoomRotationPlan(frozen?.plan)){
   if(env.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env.SCRIM_PRODUCTION_PILOT_ENABLED!=="true")return reply({error:"scrim_ffa_not_enabled"},409);
   const allocation=await allocateScrimRoom(env.OPS_CONTROL_DB,scope);
   if(allocation.state!=="assigned")return reply({error:"scrim_room_unavailable"},409);
  }
  return reply({status:"ok",...activation});
 }
 const result=route[2]==="activate"?await confirmScrimActivation(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],planSha256:body.planSha256,startedAt:body.startedAt}):route[2]==="cancel"?await cancelFrozenScrimPlan(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],seasonId:body.seasonId,queueKey:body.queueKey,policy:body.policy}):route[2]==="register"?await registerScrimSession(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],seasonId:body.seasonId,queueKey:body.queueKey,policy:body.policy,participantTmids:body.participantTmids,plan:body.plan??null},{requireFfaConfig:true,allowRoomPilot:env.ZENITH_COMPETITION_ENVIRONMENT==="production"&&env.SCRIM_PRODUCTION_PILOT_ENABLED==="true",allowFfa:env.ZENITH_COMPETITION_ENVIRONMENT==="testing"&&env.TEST_SCRIM_FFA_ENABLED==="true"}):body.roomFence!==undefined?await closeScrimSessionWithRoomFence(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1],roomFence:body.roomFence}):await closeLegacyScrimWithoutRoom(env.OPS_CONTROL_DB,{leagueId,scrimId:route[1]});
 return reply({status:"ok",...result});
 }catch(e){
 if(["invalid_player_economy_scope","invalid_eligibility_panel_scope"].includes(e.message))return reply({error:"invalid_player_economy_scope"},400);
 if(e.message==="player_economy_not_found")return reply({error:e.message},404);
 if(["player_economy_context_changed","eligibility_panel_context_changed"].includes(e.message))return reply({error:"player_economy_context_changed"},409);
 if(e.message==="invalid_scrim_card_scope")return reply({error:e.message},400);
 if(e.message==="scrim_card_not_found")return reply({error:e.message},404);
 if(e.message==="scrim_card_context_changed")return reply({error:e.message},409);
 if(["invalid_scrim_history_scope","invalid_scrim_history_cursor"].includes(e.message))return reply({error:e.message},400);
 if(e.message==="scrim_history_owner_required")return reply({error:e.message},403);
 if(e.message==="scrim_history_context_changed")return reply({error:e.message},409);
 if(e.message==="invalid_scrim_context_scope")return reply({error:e.message},400);
 if(e.message==="scrim_context_not_found")return reply({error:"session_not_found"},404);
 if(e.message==="scrim_context_changed")return reply({error:e.message},409);
 if(e.message==="invalid_manual_room_context")return reply({error:e.message},400);
 if(e.message==="manual_room_context_conflict")return reply({error:e.message},409);
 if(e.message==="invalid_room_interruption_authorization")return reply({error:e.message},400);
 if(e.message==="room_interruption_authorization_conflict")return reply({error:e.message},409);
 if(["invalid_room_assignment","invalid_room_assignment_scope","invalid_scrim_room_close_fence"].includes(e.message))return reply({error:e.message},400);
 if(e.message==="room_assignment_session_not_found")return reply({error:e.message},404);
 if(typeof e.message==="string"&&/^room_assignment_[a-z_]+$/.test(e.message))return reply({error:e.message},409);
 if(e.message==="scrim_ffa_not_enabled")return reply({error:e.message},409);
 if(["invalid_scrim_identity","invalid_scrim_policy","invalid_scrim_participants","invalid_scrim_plan","invalid_scrim_plan_cancellation","invalid_scrim_activation"].includes(e.message))return reply({error:e.message},400);
 if(["scrim_registration_conflict","scrim_not_closable","scrim_room_close_context_changed","scrim_participant_suspended","scrim_season_unavailable","scrim_plan_admission_denied","scrim_plan_identity_changed","scrim_plan_context_changed","scrim_plan_cancellation_conflict","scrim_plan_cancelled","scrim_activation_context_changed","scrim_activation_conflict","scrim_validity_policy_required","scrim_validity_binding_conflict","scrim_ffa_config_changed","scrim_ffa_not_enabled"].includes(e.message))return reply({error:e.message},409);
 return reply({error:"coordinator_operation_failed"},503);
 }
}

// Compatibility only for legacy no-room sessions. Atomic conditional update
// avoids a check/write gap and does not fabricate a fenced receipt.
async function closeLegacyScrimWithoutRoom(db,{leagueId,scrimId}){
 await db.prepare("UPDATE scrim_intake_sessions SET status='closed',closed_at=? WHERE league_id=? AND scrim_id=? AND status='collecting' AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=? AND r.session_kind='scrim' AND r.session_id=?)").bind(Math.floor(Date.now()/1000),leagueId,scrimId,leagueId,scrimId).run();
 const r=await db.prepare("SELECT status,closed_at FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 if(r?.status!=="closed")throw Error("scrim_room_close_context_changed");
 return {scrimId,status:r.status,closedAt:r.closed_at};
}
