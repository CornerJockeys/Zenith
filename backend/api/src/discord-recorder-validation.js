import {RECORDER_INSTANCE_VERSION,RECORDER_INSTANCE_TTL_SECONDS} from "./recorder-instance-http.js";

export async function readDiscordRecorderValidation(db,leagueId,discordUserId,now=Math.floor(Date.now()/1000)){
 if(!/^\d{5,32}$/.test(String(discordUserId??"")))return {state:"not_registered"};
 const player=await db.prepare("SELECT membership_status FROM player_records WHERE league_id=? AND discord_user_id=?").bind(leagueId,discordUserId).first();
 if(!player)return {state:"not_registered"};
 if(player.membership_status!=="active")return {state:"not_active"};
 const o=await db.prepare(`SELECT d.instance_checked_at AS checkedAt,d.instance_version AS version,d.instance_account_match AS accountMatch FROM recorder_devices d JOIN player_records p ON p.league_id=d.league_id AND p.tmid_number=d.tmid_number WHERE d.league_id=? AND d.discord_user_id=? AND d.revoked_at IS NULL AND p.discord_user_id=d.discord_user_id AND p.tm_account_id=d.tm_account_id AND p.membership_status='active' ORDER BY d.instance_checked_at DESC,d.created_at DESC,d.device_id LIMIT 1`).bind(leagueId,discordUserId).first();
 if(!o)return {state:"no_device"};
 if(o.checkedAt==null)return {state:"not_seen"};
 const seen=Number(o.checkedAt);
 if(!Number.isSafeInteger(seen)||seen>now||now-seen>RECORDER_INSTANCE_TTL_SECONDS)return {state:"stale"};
 if(o.version!==RECORDER_INSTANCE_VERSION)return {state:"incompatible"};
 if(o.accountMatch==="mismatch")return {state:"account_mismatch"};
 if(o.accountMatch!=="matches")return {state:"account_unknown"};
 return {state:"validated"};
}
export function formatDiscordRecorderValidation(r){
 const retry="Open Trackmania with Zenith Recorder, enter a map so your game account is observable, and try again after the next check (usually within 15 seconds).";
 switch(r?.state){
  case "validated":return "**Recorder self-check: validated**\nA linked recorder authenticated recently, reported a compatible version and observed your linked Trackmania account. This expires after 30 seconds; it is not code attestation, anti-cheat verification, room admission or competitive credit.";
  case "not_registered":return "Register your Zenith player identity first.";
  case "not_active":return "Your Zenith membership is not active. Recorder self-checks currently require active membership.";
  case "no_device":return "No authorized recorder is linked to your current Zenith identity. Complete pairing first.";
  case "not_seen":return "Your linked recorder has not reported an instance check. "+retry;
  case "stale":return "Your last authenticated recorder check has expired. "+retry;
  case "incompatible":return "Your recorder reports an unsupported version. Install the current Zenith Recorder.";
  case "account_mismatch":return "Your recorder's observed Trackmania account does not match your linked Zenith identity. Check the signed-in game account.";
  case "account_unknown":return "Your recorder checked in but could not observe your local Trackmania account. "+retry;
  default:return "Recorder validation is temporarily unavailable.";
 }
}
