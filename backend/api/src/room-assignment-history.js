import {readManualScrimRoom} from "./scrim-manual-room-context.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const clean=(x,n)=>typeof x==="string"&&x.length>=1&&x.length<=n&&x===x.trim()&&!/[\u0000-\u001f\u007f]/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const fail=x=>{throw Error(x)};
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
function scope(a){if(!key(a.leagueId)||!key(a.sessionId)||!["match","scrim"].includes(a.sessionKind))fail("invalid_room_assignment_scope");return [a.leagueId,a.sessionKind,a.sessionId];}
const latest=(db,a)=>db.prepare("SELECT * FROM current_session_room_assignments WHERE league_id=? AND session_kind=? AND session_id=?").bind(...scope(a)).first();
async function session(db,a){
 scope(a);
 return a.sessionKind==="match"?db.prepare("SELECT season_id,status,CAST(schedule_version AS TEXT) AS scope_token FROM matches WHERE league_id=? AND match_id=?").bind(a.leagueId,a.sessionId).first():
 db.prepare("SELECT s.season_id,s.status,p.plan_sha256 AS scope_token FROM scrim_intake_sessions s LEFT JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id WHERE s.league_id=? AND s.scrim_id=?").bind(a.leagueId,a.sessionId).first();
}
const dto=r=>r?{revision:r.revision,planId:r.plan_id,seasonId:r.season_id,scopeToken:r.scope_token,state:r.state,provider:r.provider,clubId:r.club_id,roomName:r.room_name,mapUids:JSON.parse(r.map_uids_json),activityId:r.activity_id,internalRoomId:r.internal_room_id,serverLogin:r.server_login,source:r.source,actorTmidNumber:r.actor_tmid_number,requestId:r.request_id,reason:r.reason,recordedAt:r.recorded_at,authority:"reported_only",joinAuthorized:false}:null;
async function authorize(db,a){
 scope(a);
 if(a.sessionKind==="scrim"){if(a.coordinatorAuthenticated!==true||a.actorTmidNumber!=null)fail("room_coordinator_required");return;}
 if(!pos(a.actorTmidNumber)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
}
export async function readRoomAssignmentHistory(db,a){
 await authorize(db,a);
 const gen=await generation(db,a.leagueId),s=await session(db,a);if(!s)fail("room_assignment_session_not_found");
 const rows=(await db.prepare("SELECT * FROM session_room_assignment_revisions WHERE league_id=? AND session_kind=? AND session_id=? ORDER BY revision DESC LIMIT 101").bind(...scope(a)).all()).results??[];
 if(gen!==await generation(db,a.leagueId))fail("room_assignment_context_changed");
 return {leagueId:a.leagueId,sessionKind:a.sessionKind,sessionId:a.sessionId,seasonId:s.season_id,scopeToken:s.scope_token,sessionStatus:s.status,generation:gen,revision:rows[0]?.revision??0,current:dto(rows[0]),stale:!!rows[0]&&(rows[0].scope_token!==s.scope_token||rows[0].season_id!==s.season_id),history:rows.slice(0,100).map(dto),historyTruncated:rows.length>100,providerWritesAllowed:false,joinAuthorized:false};
}
export async function readReportedRoom(db,a){
 const r=await latest(db,a);if(!r)return a.sessionKind==="scrim"?readManualScrimRoom(db,{leagueId:a.leagueId,scrimId:a.sessionId}):null;
 const s=await session(db,a),stale=!s||s.scope_token!==r.scope_token||s.season_id!==r.season_id;
 return {provider:r.provider,clubId:r.club_id,activityId:r.activity_id,internalRoomId:r.internal_room_id,serverLogin:r.server_login,roomName:r.room_name,status:stale||r.state==="uncertain"?"failed":r.state==="reported_ready"?"ready":r.state,updatedAt:r.recorded_at,planId:r.plan_id,scopeToken:r.scope_token,assignmentRevision:r.revision,authority:"reported_only",stale};
}
export async function recordRoomAssignment(db,a,{now=Math.floor(Date.now()/1000)}={}){
 await authorize(db,a);
 const i=a.input;
 if(i?.confirm!==true||!key(i.requestId)||!key(i.planId)||!key(i.scopeToken)||!["planned","provisioning","reported_ready","uncertain","closed"].includes(i.state)||!Number.isSafeInteger(i.expectedRevision)||i.expectedRevision<0||!Number.isSafeInteger(i.expectedGeneration)||i.expectedGeneration<0||!clean(i.reason,500)||!pos(now)||!["nadeo-club","nadeo-competition"].includes(i.provider)||!pos(i.clubId)||!clean(i.roomName,20)||!Array.isArray(i.mapUids)||i.mapUids.length<1||i.mapUids.length>32||i.mapUids.some(x=>!clean(x,120))||[i.activityId,i.internalRoomId,i.serverLogin].some(x=>x!=null&&!clean(x,120))||i.state==="closed"&&i.attestProviderClosed!==true)fail("invalid_room_assignment");
 if(a.sessionKind==="scrim"&&!sha(i.scopeToken)||a.sessionKind==="match"&&!/^[1-9]\d*$/.test(i.scopeToken))fail("invalid_room_assignment");
 if(i.state==="reported_ready"&&(!i.activityId||!i.internalRoomId||i.attestReadback!==true))fail("invalid_room_assignment");
 const source=a.sessionKind==="match"?"staff_attested":"coordinator_reported",actor=a.actorTmidNumber??null;
 const lookup=()=>db.prepare("SELECT * FROM session_room_assignment_revisions WHERE league_id=? AND request_id=?").bind(a.leagueId,i.requestId).first();
 const exact=r=>{
  if(!r||r.session_kind!==a.sessionKind||r.session_id!==a.sessionId||r.revision!==i.expectedRevision+1||r.expected_generation!==i.expectedGeneration||r.plan_id!==i.planId||r.scope_token!==i.scopeToken||r.state!==i.state||r.provider!==i.provider||r.club_id!==i.clubId||r.room_name!==i.roomName||r.map_uids_json!==JSON.stringify(i.mapUids)||r.activity_id!==(i.activityId??null)||r.internal_room_id!==(i.internalRoomId??null)||r.server_login!==(i.serverLogin??null)||r.source!==source||r.actor_tmid_number!==actor||r.reason!==i.reason)fail("room_assignment_request_conflict");
  return dto(r);
 };
 const old=await lookup();if(old)return exact(old);
 const view=await readRoomAssignmentHistory(db,a);
 if(view.generation!==i.expectedGeneration||view.revision!==i.expectedRevision||i.state!=="closed"&&view.scopeToken!==i.scopeToken)fail("room_assignment_context_changed");
 const seasonId=i.state==="closed"?view.current?.seasonId:view.seasonId;if(!seasonId)fail("room_assignment_transition_invalid");
 try{await db.prepare("INSERT INTO session_room_assignment_revisions(league_id,session_kind,session_id,season_id,revision,plan_id,scope_token,expected_generation,state,provider,club_id,room_name,map_uids_json,activity_id,internal_room_id,server_login,source,actor_tmid_number,request_id,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.sessionKind,a.sessionId,seasonId,i.expectedRevision+1,i.planId,i.scopeToken,i.expectedGeneration,i.state,i.provider,i.clubId,i.roomName,JSON.stringify(i.mapUids),i.activityId??null,i.internalRoomId??null,i.serverLogin??null,source,actor,i.requestId,i.reason,now).run();}
 catch(e){const concurrent=await lookup();if(concurrent)return exact(concurrent);const code=["room_assignment_context_changed","room_assignment_transition_invalid","room_assignment_provider_conflict"].find(x=>String(e?.message??"").includes(x));if(code)fail(code);throw e;}
 return exact(await lookup());
}

// Coordinator journal deliveries have stable intent and predecessor identity.
// The league generation is a transport CAS, not part of the PG event. A
// retry of a committed request uses its original CAS; a new write uses the
// current CAS and cannot rebase across another assignment revision.
export async function deliverCoordinatorRoomAssignment(db,a){
 await authorize(db,a);
 const i=a.input;
 if(a.sessionKind!=="scrim"||!i||!key(i.requestId)||!i.requestId.startsWith("pg-room:")||!Number.isSafeInteger(i.expectedRevision)||i.expectedRevision<0||
   (i.expectedRevision===0?i.previousRequestId!==null:!key(i.previousRequestId)||!i.previousRequestId.startsWith("pg-room:"))||
   !["planned","provisioning","reported_ready","uncertain","closed"].includes(i.state)||i.provider!=="nadeo-club"||i.state==="closed"&&i.attestProviderClosed!==true)fail("invalid_room_assignment");
 const lookup=id=>db.prepare("SELECT * FROM session_room_assignment_revisions WHERE league_id=? AND request_id=?").bind(a.leagueId,id).first();
 if(i.expectedRevision>0){
  const previous=await lookup(i.previousRequestId);
  if(!previous||previous.session_kind!=="scrim"||previous.session_id!==a.sessionId||previous.revision!==i.expectedRevision||previous.plan_id!==i.planId||previous.scope_token!==i.scopeToken||previous.source!=="coordinator_reported")fail("room_assignment_predecessor_conflict");
 }
 const old=await lookup(i.requestId);
 const expectedGeneration=old?old.expected_generation:await generation(db,a.leagueId);
 const report=await recordRoomAssignment(db,{...a,input:{...i,expectedGeneration}});
 return {leagueId:a.leagueId,sessionId:a.sessionId,...report};
}
