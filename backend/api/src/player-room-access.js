import {getPlayerIdentityByDiscord} from "./player-identity.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
import {readFrozenScrimPlan} from "./scrim-frozen-plan.js";
import {readReportedRoom} from "./room-assignment-history.js";
import {resolveMatchVerificationSnapshot} from "./match-verification-config.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
// Participant-specific status, not a grant. No credential provider is called
// until an independently commissioned native access and readiness gate exists.
export async function readPlayerRoomAccess(db,a,{now=Math.floor(Date.now()/1000)}={}){
 if(!key(a.leagueId)||!key(a.sessionId)||!["scrim","match"].includes(a.sessionKind)||!Number.isSafeInteger(now)||now<1)fail("invalid_player_room_scope");
 const g=await gen(db,a.leagueId),actor=await getPlayerIdentityByDiscord(db,a.leagueId,a.discordUserId);
 if(!actor||actor.membershipStatus!=="active"||!key(actor.tmAccountId))fail("room_participant_required");
 let scopeToken,seasonId,mapIndices=null,issues=[];
 if(a.sessionKind==="scrim"){
  const s=await db.prepare("SELECT s.season_id,s.status,s.policy,a.plan_sha256 AS active_plan FROM scrim_intake_sessions s JOIN scrim_intake_participants p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id LEFT JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id WHERE s.league_id=? AND s.scrim_id=? AND p.tmid_number=?").bind(a.leagueId,a.sessionId,actor.tmidNumber).first();
  if(!s)fail("room_participant_required");
  const f=await readFrozenScrimPlan(db,{leagueId:a.leagueId,scrimId:a.sessionId});
  if(!f||!f.plan.participants.some(x=>x.tmidNumber===actor.tmidNumber&&x.accountId===actor.tmAccountId&&x.discordUserId===actor.discordUserId))fail("room_participant_required");
  scopeToken=f.sha256;seasonId=s.season_id;
  if(s.status!=="collecting")issues.push("session_not_open");
  if(s.active_plan!==f.sha256)issues.push("scrim_activation_unconfirmed");
 }else{
  const m=await db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(a.leagueId,a.sessionId).first();
  if(!m)fail("room_participant_required");
  const snap=await resolveMatchVerificationSnapshot(db,a.leagueId,a.sessionId);
  const lineup=snap?.resolution?.matchLineup?.lineup;
  // A roster member alone is not a racing participant. Keep each map's
  // reviewed lineup separate; do not turn a rotating roster into all-map access.
  if(!lineup||!Array.isArray(lineup.maps))fail("room_participant_required");
  mapIndices=lineup.maps.filter(m=>m.players.some(p=>p.tmidNumber===actor.tmidNumber&&p.accountId===actor.tmAccountId)).map(m=>m.mapIndex);
  if(!mapIndices.length)fail("room_participant_required");
  scopeToken=String(m.schedule_version);seasonId=m.season_id;
  if(m.status!=="scheduled")issues.push("session_not_open");
  if(snap.resolution.unresolved.length)issues.push("match_lineup_or_policy_unconfirmed");
  issues.push("match_join_window_and_active_map_uncommissioned");
 }
 const restrictions=await readModerationRestrictions(db,{leagueId:a.leagueId,tmidNumbers:[actor.tmidNumber],asOf:now,activity:a.sessionKind==="scrim"?"scrims":"official"});
 if(restrictions[0]?.moderationActive!==false)issues.push("personal_access_restricted");
 const room=await readReportedRoom(db,a);
 if(!room||room.stale||room.scopeToken!==scopeToken||room.status!=="ready")issues.push("room_readiness_unconfirmed");
 const season=await db.prepare("SELECT status,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(a.leagueId,seasonId).first();
 if(!season||season.status!=="active"||season.ends_at!=null&&season.ends_at<=now)issues.push("season_not_active");
 if(g!==await gen(db,a.leagueId))fail("player_room_context_changed");
 return {sessionKind:a.sessionKind,sessionId:a.sessionId,seasonId,scopeToken,assignmentRevision:room?.assignmentRevision??null,mapIndices,
  status:"unavailable",issues:[...issues,"native_access_uncommissioned"],joinAuthorized:false,providerWriteAllowed:false};
}
