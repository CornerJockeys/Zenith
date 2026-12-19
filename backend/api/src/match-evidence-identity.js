import {readReportedRoom} from "./room-assignment-history.js";
// Room observations are client evidence, never proof of admission or trusted completion.
const str=v=>typeof v==="string"&&v.trim()?v.trim():null;
const name=v=>str(v)?.toLowerCase()??null;
export async function readExpectedMatchRoom(db,leagueId,matchId){
 const reported=await readReportedRoom(db,{leagueId,sessionKind:"match",sessionId:matchId});if(reported)return reported;
 const r=await db.prepare("SELECT provider,club_id,activity_id,internal_room_id,expected_server_login,expected_room_name,status,updated_at FROM match_room_assignments WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 return r?{provider:r.provider??null,clubId:r.club_id??null,activityId:r.activity_id??null,internalRoomId:r.internal_room_id??null,serverLogin:r.expected_server_login??null,roomName:r.expected_room_name??null,status:r.status,updatedAt:r.updated_at}:null;
}
export function roomIdentity(room){
 return room?JSON.stringify([room.provider??null,room.clubId??null,room.activityId??null,room.internalRoomId??null,room.serverLogin??null,room.roomName??null,...(room.planId?[room.planId,room.scopeToken,room.authority]:[])]):null;
}
export function inspectRecordingRoom(raw,snapshot){
 const findings=[],add=(code,severity,details={})=>findings.push({code,severity,...details});
 const match=snapshot?.match??{},expected=snapshot?.expectedRoom??null,kind=snapshot?.sessionType??"matches";
 if(expected?.authority==="reported_only")add("room_provider_authority_uncommissioned","review");
 if(expected?.stale)add("expected_room_scope_stale","block");
 if(raw?.matchId!=null&&raw.matchId!==match.matchId||raw?.sessionId!=null&&raw.sessionId!==match.matchId)
  add("recording_match_identity_mismatch","block");
 if(raw?.source!=="zenith-recorder"){
  if(expected?.serverLogin)add("recording_room_identity_unavailable","review");
  return findings;
 }
 const events=Array.isArray(raw.events)?raw.events:[];
 const open=events.filter(e=>e.kind==="session_open"),contexts=events.filter(e=>e.kind==="room_context");
 const logins=new Set();
 for(const e of open)if(e.data?.roomIdentifierType==="server_login"&&str(e.data.observedRoomId))logins.add(str(e.data.observedRoomId));
 for(const e of contexts){
  const d=e.data??{};
  if(d.requestedSessionId!=null&&d.requestedSessionId!==match.matchId||d.sessionType!=null&&d.sessionType!==kind)
   add("recording_session_context_mismatch","block");
  if(str(d.observedServerLogin))logins.add(str(d.observedServerLogin));
  const cached=d.backendContext;
  if(cached&&(cached.sessionId!==match.matchId||cached.sessionType!==kind||
    match.scheduleVersion!=null&&cached.scheduleVersion!==match.scheduleVersion||
    match.seasonId!=null&&cached.seasonId!==match.seasonId||expected?.planId!=null&&cached.expectedRoom?.planId!=null&&cached.expectedRoom.planId!==expected.planId))
   add("recording_cached_context_mismatch","review");
  if(str(expected?.roomName)&&str(d.observedRoomName)&&expected.roomName!==d.observedRoomName)
   add("recording_room_name_differs","review");
 }
 if(logins.size>1)add("recording_room_observations_conflict","block");
 if(str(expected?.serverLogin)){
  if(!logins.size)add("recording_room_identity_unavailable","review");
  else if([...logins].some(v=>v!==expected.serverLogin))add("recording_server_login_mismatch","block");
 }else add("expected_server_login_unknown","review");
 if(expected&&expected.status!=="ready"&&expected.status!=="closed")add("expected_room_not_ready","review");
 if(events.some(e=>e.kind==="capture_stopped"&&e.data?.reason==="observed_server_changed"))
  add("recording_stopped_on_room_change","review");
 return findings;
}
// Account IDs and logins are exact, case-sensitive identifiers. Display names are
// only a unique legacy bridge; an explicit but unmatched ID is never ignored.
export function buildParticipantResolver(roster,{strict=false}={}){
 const stable=new Map(),names=new Map();
 const add=(index,k,p)=>{if(!k)return;const a=index.get(k)??new Set();a.add(p);index.set(k,a);};
 for(const p of roster??[]){
  for(const k of [str(p.login),str(p.accountId),str(p.wsid)])add(stable,k,p);
  add(names,name(p.name),p);
 }
 return (p,podium=[])=>{
  const direct=[str(p.accountId),str(p.wsid),str(p.login)].filter(Boolean);
  const display=name(p.name);
  let keys=direct;
  if(!keys.length&&display){
   const candidates=podium.filter(q=>name(q.name)===display);
   if(candidates.length>1)return {entry:null,code:"participant_identity_ambiguous"};
   if(candidates.length===1)keys=[str(candidates[0].accountId),str(candidates[0].wsid),str(candidates[0].login)].filter(Boolean);
  }
  if(keys.length){
   const groups=keys.map(k=>stable.get(k));
   if(groups.some(g=>g?.size>1))return {entry:null,code:"participant_identity_ambiguous"};
   if(groups.some(g=>!g))return {entry:null,code:"participant_stable_identity_unconfirmed"};
   const entries=new Set(groups.map(g=>[...g][0]));
   if(entries.size!==1)return {entry:null,code:"participant_identity_conflict"};
   return {entry:[...entries][0],code:null};
  }
  const candidates=names.get(display);
  if(candidates?.size>1)return {entry:null,code:"participant_identity_ambiguous"};
  if(candidates?.size===1)return strict?{entry:null,code:"participant_stable_identity_required"}:{entry:[...candidates][0],code:null};
  return {entry:null,code:"unknown_participant"};
 };
}
