import {readScrimRoomMapSnapshot} from "./scrim-room-pool.js";
import {isFfaPlan} from "./scrim-format.js";
import {readFrozenScrimPlan,isRoomRotationPlan} from "./scrim-frozen-plan.js";
import {readScrimActivation} from "./scrim-plan-activation.js";
import {readReportedRoom} from "./room-assignment-history.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const fail=x=>{throw Error(x)};
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);

// Evidence context, never admission or access. Legacy participants can still
// read their context, but lack a confirmed plan/side and activation.
export async function readScrimParticipantContext(db,a){
 if(!key(a.leagueId)||!key(a.scrimId)||!Number.isSafeInteger(a.tmidNumber)||a.tmidNumber<1||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!["testing","production"].includes(a.environment))fail("invalid_scrim_context_scope");
 const scope={leagueId:a.leagueId,scrimId:a.scrimId};
 const g=await generation(db,a.leagueId);
 const read=async()=>{
  const row=await db.prepare(`SELECT s.season_id,s.status,s.queue_key,s.policy,r.tm_account_id
   FROM scrim_intake_sessions s JOIN scrim_intake_participants p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
   JOIN player_records r ON r.league_id=p.league_id AND r.tmid_number=p.tmid_number
   WHERE s.league_id=? AND s.scrim_id=? AND p.tmid_number=? AND r.discord_user_id=?`)
   .bind(a.leagueId,a.scrimId,a.tmidNumber,a.discordUserId).first();
  if(!row||(a.environment==="testing"&&row.season_id!=="sandbox-weekend"))return null;
  const f=await readFrozenScrimPlan(db,scope);
  if(f&&(f.plan.seasonId!==row.season_id||f.plan.queueKey!==row.queue_key||f.plan.policy!==row.policy))fail("scrim_context_changed");
  const own=f?.plan.participants.find(p=>p.tmidNumber===a.tmidNumber&&p.discordUserId===a.discordUserId&&p.accountId===row.tm_account_id);
  if(f&&!own)return null;
  const activation=await readScrimActivation(db,scope);
  const activationState=!f?"plan_unconfirmed":!activation?"activation_unconfirmed":activation.planSha256!==f.sha256?"activation_conflict":"activation_confirmed";
  const expectedRoom=await readReportedRoom(db,{leagueId:a.leagueId,sessionKind:"scrim",sessionId:a.scrimId});
  const roomMaps=isRoomRotationPlan(f?.plan)?await readScrimRoomMapSnapshot(db,scope):null;
  return {sessionType:"scrims",sessionId:a.scrimId,seasonId:row.season_id,status:row.status,scopeToken:f?.sha256??null,queueKey:row.queue_key,policy:row.policy,
   activationState,side:own?.side??null,...(isFfaPlan(f?.plan)?{sidePolicyVersion:'ffa-slot-order-v1'}:{}),maps:f?.plan.maps??[],roomMaps,expectedRoom,
   roomContextState:!expectedRoom?"manual_room_unreported":expectedRoom.stale||expectedRoom.scopeToken!==f?.sha256?"reported_room_stale":"reported_room_only",
   joinAuthorized:false,automaticBindingAllowed:false,competitiveCreditConfirmed:false};
 };
 const first=await read();
 if(!first)fail("scrim_context_not_found");
 if(JSON.stringify(first)!==JSON.stringify(await read())||g!==await generation(db,a.leagueId))fail("scrim_context_changed");
 return first;
}
