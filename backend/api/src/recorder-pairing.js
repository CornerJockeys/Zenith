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
export async function approveRecorderPairing(env,leagueId,discordUserId,userCode){
 const db=env.OPS_CONTROL_DB,t=now();
 if(typeof userCode!=="string"||! /^[0-9A-F]{16}$/.test(userCode))return reply({error:"invalid_pairing_code"},400);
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
 if(!row||row.consumed_at!=null)return reply({error:"pairing_not_available"},410);
 if(!row.approved_at)return reply({status:"pending"},202);
 const capability=await issueRecorderCapability(env,leagueId,row.approved_discord_id);
 if(!capability.ok)return capability;
 const consumed=await db.prepare("UPDATE recorder_pairings SET consumed_at=? WHERE league_id=? AND pairing_id=? AND secret_hash=? AND consumed_at IS NULL AND expires_at>?").bind(t,leagueId,pairingId,secretHash,t).run();
 if(Number(consumed.meta?.changes??0)!==1)return reply({error:"pairing_not_available"},410);
 return capability;
}
