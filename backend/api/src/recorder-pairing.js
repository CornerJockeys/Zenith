import {issueRecorderCapability} from "./capability-sessions.js";
const now=()=>Math.floor(Date.now()/1000);
const randomHex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,"0")).join("");
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function createRecorderPairing(env,leagueId){
 const db=env.OPS_CONTROL_DB;
 if(!db||!env.TM_OPS_SESSION_SIGNING_SECRET)return reply({error:"pairing_unavailable"},503);
 const t=now(),pairingId=randomHex(16),secret=randomHex(32),userCode=randomHex(8).toUpperCase();
 // Bound outstanding challenges. Expired rows can be removed without touching recording evidence.
 await db.prepare("DELETE FROM recorder_pairings WHERE expires_at<=?").bind(t).run();
 const inserted=await db.prepare("INSERT INTO recorder_pairings(league_id,pairing_id,secret_hash,user_code,created_at,expires_at) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM recorder_pairings WHERE league_id=? AND expires_at>?)<1000").bind(leagueId,pairingId,await hash(secret),userCode,t,t+300,leagueId,t).run();
 if(Number(inserted.meta?.changes??0)!==1)return reply({error:"pairing_capacity_reached"},429);
 return reply({pairingId,secret,userCode,expiresAt:t+300,pollIntervalSeconds:5});
}
// Accept the recorder's displayed code or its canonical wire representation.
export function normalizeRecorderPairingCode(value){
 if(typeof value!=="string"||![16,19].includes(value.length))return null;
 if(!/^(?:[0-9a-f]{16}|[0-9a-f]{4}(?:-[0-9a-f]{4}){3})$/i.test(value))return null;
 return value.replaceAll("-","").toUpperCase();
}
export async function approveRecorderPairing(env,leagueId,discordUserId,userCode){
 const db=env.OPS_CONTROL_DB,t=now();
 userCode=normalizeRecorderPairingCode(userCode);
 if(!userCode)return reply({error:"invalid_pairing_code"},400);
 const player=await db.prepare("SELECT tmid_number,tm_account_id FROM player_records WHERE league_id=? AND discord_user_id=?").bind(leagueId,discordUserId).first();
 if(!player?.tm_account_id)return reply({error:"registered_player_required"},403);
 const saved=await db.prepare("UPDATE recorder_pairings SET approved_discord_id=?,approved_at=? WHERE league_id=? AND user_code=? AND expires_at>? AND approved_at IS NULL AND consumed_at IS NULL").bind(discordUserId,t,leagueId,userCode,t).run();
 if(Number(saved.meta?.changes??0)!==1)return reply({error:"pairing_not_available"},409);
 return reply({status:"approved"});
}
export async function redeemRecorderPairing(request,env,leagueId,pairingId){
 const secret=request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
 if(!secret)return reply({error:"unauthorized"},401);
 const db=env.OPS_CONTROL_DB,t=now(),secretHash=await hash(secret);
 const row=await db.prepare("SELECT approved_discord_id,approved_at,consumed_at FROM recorder_pairings WHERE league_id=? AND pairing_id=? AND secret_hash=? AND expires_at>?").bind(leagueId,pairingId,secretHash,t).first();
 if(!row)return reply({error:"pairing_not_available"},410);
 if(row.consumed_at!=null){
  const renewed=await handleRecorderDevice(request,env,leagueId,pairingId,"renew");
  if(!renewed.ok)return renewed;
  return reply({...await renewed.json(),deviceId:pairingId,deviceCredential:secret});
 }
 if(!row.approved_at)return reply({status:"pending"},202);
 const deviceId=pairingId;
 const credential=secret; // Reuse the private 256-bit challenge as the device credential, never the public code.
 const credentialHash=await hash(credential);
 const capability=await issueRecorderCapability(env,leagueId,row.approved_discord_id,deviceId);
 if(!capability.ok)return capability;
 const payload=await capability.json();
 const actor=payload.session.actor;
 // Atomic device creation and pairing consumption. A concurrent redemption cannot
 // replace an existing device credential, and a failed insert cannot consume the code.
 const results=await db.batch([
 db.prepare("INSERT INTO recorder_devices(league_id,device_id,discord_user_id,tmid_number,tm_account_id,credential_hash,created_at,last_used_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM recorder_pairings WHERE league_id=? AND pairing_id=? AND secret_hash=? AND approved_discord_id=? AND consumed_at IS NULL AND expires_at>?) ON CONFLICT(league_id,device_id) DO NOTHING").bind(leagueId,deviceId,actor.discordUserId,actor.tmidNumber,actor.tmAccountId,credentialHash,t,t,leagueId,pairingId,secretHash,row.approved_discord_id,t),
 db.prepare("UPDATE recorder_pairings SET consumed_at=? WHERE league_id=? AND pairing_id=? AND secret_hash=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM recorder_devices WHERE league_id=? AND device_id=? AND credential_hash=?)").bind(t,leagueId,pairingId,secretHash,leagueId,deviceId,credentialHash)
 ]);
 if(Number(results[0]?.meta?.changes??0)!==1||Number(results[1]?.meta?.changes??0)!==1){
  const renewed=await handleRecorderDevice(request,env,leagueId,deviceId,"renew");
  if(!renewed.ok)return renewed;
  return reply({...await renewed.json(),deviceId,deviceCredential:credential});
 }
 return reply({...payload,deviceId,deviceCredential:credential});
}

export async function handleRecorderDevice(request,env,leagueId,deviceId,action){
 const db=env.OPS_CONTROL_DB;
 if(!db)return reply({error:"device_registry_unavailable"},503);
 const secret=request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
 if(!secret)return reply({error:"unauthorized"},401);
 const digest=await hash(secret),t=now();
 if(action==="revoke"){
  // Idempotent for a valid credential, even if previously revoked.
  const result=await db.prepare("UPDATE recorder_devices SET revoked_at=COALESCE(revoked_at,?) WHERE league_id=? AND device_id=? AND credential_hash=?").bind(t,leagueId,deviceId,digest).run();
  return Number(result.meta?.changes??0)===1?reply({status:"revoked"}):reply({error:"invalid_device_credential"},401);
 }
 if(action!=="renew")return reply({error:"invalid_device_action"},400);
 const row=await db.prepare("SELECT d.discord_user_id FROM recorder_devices d JOIN player_records p ON p.league_id=d.league_id AND p.tmid_number=d.tmid_number WHERE d.league_id=? AND d.device_id=? AND d.credential_hash=? AND d.revoked_at IS NULL AND p.discord_user_id=d.discord_user_id AND p.tm_account_id=d.tm_account_id").bind(leagueId,deviceId,digest).first();
 if(!row)return reply({error:"invalid_device_credential"},401);
 const response=await issueRecorderCapability(env,leagueId,row.discord_user_id,deviceId);
 if(!response.ok)return response;
 const updated=await db.prepare("UPDATE recorder_devices SET last_used_at=? WHERE league_id=? AND device_id=? AND credential_hash=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM player_records p WHERE p.league_id=recorder_devices.league_id AND p.tmid_number=recorder_devices.tmid_number AND p.discord_user_id=recorder_devices.discord_user_id AND p.tm_account_id=recorder_devices.tm_account_id)").bind(t,leagueId,deviceId,digest).run();
 if(Number(updated.meta?.changes??0)!==1)return reply({error:"invalid_device_credential"},401);
 return response;
}

export async function listRecorderDevices(env,leagueId,discordUserId){
 const db=env.OPS_CONTROL_DB;
 if(!db)return reply({error:"device_registry_unavailable"},503);
 const {results}=await db.prepare("SELECT device_id AS deviceId,created_at AS createdAt,last_used_at AS lastUsedAt,revoked_at AS revokedAt FROM recorder_devices WHERE league_id=? AND discord_user_id=? ORDER BY created_at DESC,device_id LIMIT 100").bind(leagueId,discordUserId).all();
 return reply({devices:results??[]});
}
export async function revokeOwnedRecorderDevice(env,leagueId,discordUserId,deviceId){
 const db=env.OPS_CONTROL_DB;
 if(!db)return reply({error:"device_registry_unavailable"},503);
 const result=await db.prepare("UPDATE recorder_devices SET revoked_at=COALESCE(revoked_at,?) WHERE league_id=? AND discord_user_id=? AND device_id=?").bind(now(),leagueId,discordUserId,deviceId).run();
 return Number(result.meta?.changes??0)===1?reply({status:"revoked"}):reply({error:"device_not_found"},404);
}
