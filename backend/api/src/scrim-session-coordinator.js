import {isFfaPlan} from "./scrim-format.js";
// Internal service boundary. Only trusted coordinators may call these functions.
// No player upload can register a session, change its policy or add participants.
import {isRoomRotationPlan,normalizeScrimPlanRequest,prepareFrozenScrimPlan,readFrozenScrimPlan,frozenPlanMatchesRequest} from "./scrim-frozen-plan.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
const keyPattern=/^[A-Za-z0-9._:-]{1,120}$/;
function validateKey(value){if(typeof value!=="string"||!keyPattern.test(value))throw new Error("invalid_scrim_identity");}
export async function registerScrimSession(db,{leagueId,scrimId,seasonId,queueKey,policy,participantTmids,plan=null},{now=Math.floor(Date.now()/1000),allowFfa=false,allowRoomPilot=false,requireFfaConfig=false}={}){
 for(const key of [leagueId,scrimId,seasonId,queueKey])validateKey(key);
 if(!["competitive","casual","development"].includes(policy))throw new Error("invalid_scrim_policy");
 if(!Array.isArray(participantTmids)||participantTmids.length<2||participantTmids.length>64||
 participantTmids.some(n=>!Number.isSafeInteger(n)||n<1)||new Set(participantTmids).size!==participantTmids.length)
 throw new Error("invalid_scrim_participants");
 const ids=[...participantTmids].sort((a,b)=>a-b);
 const request=plan===null?null:normalizeScrimPlanRequest(plan,ids);
 const roomPilot=isRoomRotationPlan(request);
 if(roomPilot&&(!allowRoomPilot||policy!=="development"||queueKey!=="pilot"||seasonId==="sandbox-weekend"))throw Error("scrim_ffa_not_enabled");
 if(isFfaPlan(request)&&!roomPilot&&(!allowFfa||policy!=="development"))throw Error("scrim_ffa_not_enabled");
 if(isFfaPlan(request)&&!roomPilot&&requireFfaConfig&&(!Number.isSafeInteger(request.configRevision)||seasonId!=='sandbox-weekend'||queueKey!=='development'))throw Error('scrim_ffa_config_changed');
 const lookup=()=>db.prepare("SELECT season_id,queue_key,policy,status FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 const compare=async row=>{
 const members=await db.prepare("SELECT tmid_number FROM scrim_intake_participants WHERE league_id=? AND scrim_id=? ORDER BY tmid_number").bind(leagueId,scrimId).all();
 if(row.season_id!==seasonId||row.queue_key!==queueKey||row.policy!==policy||
 JSON.stringify((members.results??[]).map(x=>Number(x.tmid_number)))!==JSON.stringify(ids))throw new Error("scrim_registration_conflict");
 const frozen=await readFrozenScrimPlan(db,{leagueId,scrimId});
 if(request&&!frozen||frozen&&(!request||!frozenPlanMatchesRequest(frozen.plan,request)))throw Error("scrim_registration_conflict");
 return {scrimId,status:row.status,...(frozen?{planSha256:frozen.sha256}: {})};
 };
 const existing=await lookup();if(existing)return compare(existing);
 // Ineligibility for official fixtures does not prohibit earning eligibility
 // through scrims. Only the personal moderation scope bars new registration.
 const restrictions=await readModerationRestrictions(db,{leagueId,tmidNumbers:ids,asOf:now,activity:"scrims"});
 if(restrictions.some(x=>x.moderationActive!==false))throw Error("scrim_participant_suspended");
 const frozen=request?await prepareFrozenScrimPlan(db,{leagueId,scrimId,seasonId,queueKey,policy,request,now}):null;
 // Batch is atomic; a concurrent registration conflicts on the primary key and cannot merge rosters.
 try{
 await db.batch([
 db.prepare("INSERT INTO scrim_intake_sessions(league_id,scrim_id,season_id,queue_key,policy,created_at) VALUES(?,?,?,?,?,?)")
 .bind(leagueId,scrimId,seasonId,queueKey,policy,now),
 ...ids.map(id=>db.prepare("INSERT INTO scrim_intake_participants(league_id,scrim_id,tmid_number) VALUES(?,?,?)").bind(leagueId,scrimId,id)),
 ...(frozen?[frozen.statement]:[])
 ]);
 }catch(error){const concurrent=await lookup();if(!concurrent){const code=["scrim_validity_policy_required","scrim_validity_binding_conflict","scrim_ffa_config_changed"].find(x=>String(error?.message??"").includes(x));if(code)throw Error(code);throw error;}return compare(concurrent);}
 return {scrimId,status:"collecting",...(frozen?{planSha256:frozen.sha256}:{})};
}

export async function closeScrimSession(db,{leagueId,scrimId}){
 validateKey(leagueId);validateKey(scrimId);
 await db.prepare("UPDATE scrim_intake_sessions SET status='closed',closed_at=? WHERE league_id=? AND scrim_id=? AND status='collecting'")
 .bind(Math.floor(Date.now()/1000),leagueId,scrimId).run();
 const row=await db.prepare("SELECT status,closed_at FROM scrim_intake_sessions WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 if(row?.status!=="closed")throw new Error("scrim_not_closable");
 return {scrimId,status:row.status,closedAt:row.closed_at};
}

// New coordinator workers always carry a frozen PG preclosure room receipt.
// Atomic insert/trigger prevents concurrent room revision from overtaking close.
export async function closeScrimSessionWithRoomFence(db,{leagueId,scrimId,roomFence}){
 validateKey(leagueId);validateKey(scrimId);
 const f=roomFence;
 if(!f||!Number.isSafeInteger(f.revision)||f.revision<0||
 (f.revision===0?(f.planId!==null||f.requestId!==null):(!keyPattern.test(typeof f.planId==="string"?f.planId:"")||!keyPattern.test(typeof f.requestId==="string"?f.requestId:"")||!f.requestId.startsWith("pg-room:"))))throw Error("invalid_scrim_room_close_fence");
 const lookup=()=>db.prepare("SELECT * FROM scrim_recording_room_close_fences WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 const exact=r=>{
  if(!r||r.plan_id!==f.planId||r.room_revision!==f.revision||r.room_request_id!==f.requestId)throw Error("scrim_room_close_context_changed");
  return {scrimId,status:"closed",closedAt:r.closed_at,roomFence:{planId:r.plan_id,revision:r.room_revision,requestId:r.room_request_id}};
 };
 const previous=await lookup();if(previous)return exact(previous);
 try{await db.prepare("INSERT INTO scrim_recording_room_close_fences(league_id,scrim_id,plan_id,room_revision,room_request_id,closed_at) VALUES(?,?,?,?,?,?)").bind(leagueId,scrimId,f.planId,f.revision,f.requestId,Math.floor(Date.now()/1000)).run();}
 catch(e){const concurrent=await lookup();if(concurrent)return exact(concurrent);if(String(e?.message??"").includes("scrim_room_close_context_changed"))throw Error("scrim_room_close_context_changed");throw e;}
 return exact(await lookup());
}
