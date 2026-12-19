const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const journal=x=>typeof x==="string"&&/^[1-9][0-9]{0,18}$/.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const clean=x=>typeof x==="string"&&x===x.trim()&&x.length>0&&x.length<=500&&!/[\u0000-\u001f\u007f]/.test(x);
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
async function admin(db,a){
 if(!key(a.leagueId)||!key(a.scrimId)||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1)fail("invalid_room_interruption_authorization");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
}
const dto=r=>({leagueId:r.league_id,scrimId:r.scrim_id,requestId:r.request_id,planId:r.plan_id,scopeToken:r.scope_token,expectedJournalId:r.expected_journal_id,actorTmidNumber:r.actor_tmid_number,reason:r.reason,expiresAt:r.expires_at,operation:"mark_interrupted",providerWriteAllowed:false,createAllowed:false});
export async function readRoomInterruptionAuthorizationContext(db,a){
 await admin(db,a);
 const generation=await gen(db,a.leagueId);
 const s=await db.prepare("SELECT f.plan_sha256,s.status FROM scrim_frozen_plans f JOIN scrim_intake_sessions s ON s.league_id=f.league_id AND s.scrim_id=f.scrim_id WHERE f.league_id=? AND f.scrim_id=?").bind(a.leagueId,a.scrimId).first();
 if(!s)fail("room_interruption_authorization_conflict");
 const r=await db.prepare("SELECT plan_id,state,scope_token FROM current_session_room_assignments WHERE league_id=? AND session_kind='scrim' AND session_id=?").bind(a.leagueId,a.scrimId).first();
 if(generation!==await gen(db,a.leagueId))fail("room_interruption_authorization_conflict");
 return {scrimId:a.scrimId,generation,scopeToken:s.plan_sha256,status:s.status,reportedRoom:r?{planId:r.plan_id,state:r.state,scopeToken:r.scope_token}:null,providerWriteAllowed:false};
}
export async function authorizeRoomInterruption(db,a,{now=Math.floor(Date.now()/1000)}={}){
 await admin(db,a);const i=a.input;
 if(i?.confirm!==true||i.attestWorkersStopped!==true||!key(i.requestId)||!key(i.planId)||!sha(i.scopeToken)||!journal(i.expectedJournalId)||!Number.isSafeInteger(i.expectedGeneration)||i.expectedGeneration<0||!clean(i.reason))fail("invalid_room_interruption_authorization");
 try{await db.prepare("INSERT INTO room_interruption_authorizations(league_id,request_id,scrim_id,plan_id,scope_token,expected_journal_id,expected_generation,actor_tmid_number,reason,recorded_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,i.requestId,a.scrimId,i.planId,i.scopeToken,i.expectedJournalId,i.expectedGeneration,a.actorTmidNumber,i.reason,now,now+600).run();}
 catch(e){if(String(e.message).includes("room_interruption_authorization_conflict")||String(e.message).includes("UNIQUE constraint"))fail("room_interruption_authorization_conflict");throw e;}
 return dto(await db.prepare("SELECT * FROM room_interruption_authorizations WHERE league_id=? AND request_id=?").bind(a.leagueId,i.requestId).first());
}
// Called only through the coordinator bearer boundary. Recheck current admin,
// expiry and session scope in one query. PG exact journal CAS makes application
// idempotent; reading the authorization is not proof of worker shutdown.
export async function readRoomInterruptionAuthorization(db,a,{now=Math.floor(Date.now()/1000)}={}){
 if(a.coordinatorAuthenticated!==true||![a.leagueId,a.scrimId,a.requestId].every(key))fail("invalid_room_interruption_authorization");
 const r=await db.prepare(`SELECT r.* FROM room_interruption_authorizations r JOIN league_admins ad ON ad.league_id=r.league_id AND ad.tmid_number=r.actor_tmid_number AND ad.status='active'
 JOIN scrim_frozen_plans f ON f.league_id=r.league_id AND f.scrim_id=r.scrim_id AND f.plan_sha256=r.scope_token
 JOIN scrim_intake_sessions s ON s.league_id=r.league_id AND s.scrim_id=r.scrim_id AND s.status='collecting'
 WHERE r.league_id=? AND r.scrim_id=? AND r.request_id=? AND r.recorded_at<=? AND r.expires_at>?
 AND NOT EXISTS(SELECT 1 FROM current_session_room_assignments x WHERE x.league_id=r.league_id AND x.session_kind='scrim' AND x.session_id=r.scrim_id AND (x.plan_id<>r.plan_id OR x.scope_token<>r.scope_token OR x.state='closed'))`).bind(a.leagueId,a.scrimId,a.requestId,now,now).first();
 if(!r)fail("room_interruption_authorization_conflict");return dto(r);
}
