import { getActiveFranchiseAssignments } from "./franchise-access.js";
import { hasLeagueAdminAuthority } from "./staff-access.js";

export async function authorizeReplaySubmission(db,{leagueId,matchId,discordUserId,franchiseKey,now=Math.floor(Date.now()/1000)}) {
  if(!db||!leagueId||!matchId||!discordUserId||!franchiseKey) return {ok:false,reason:"invalid_request"};
  const match=await db.prepare("SELECT season_id,home_team_key,away_team_key,status FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  if(!match)return {ok:false,reason:"match_not_found"};
  if(match.status==="cancelled")return {ok:false,reason:"match_cancelled"};
  if(franchiseKey!==match.home_team_key&&franchiseKey!==match.away_team_key)return {ok:false,reason:"franchise_not_in_match"};
  const admin=await hasLeagueAdminAuthority(db,leagueId,discordUserId);
  if(admin)return {ok:true,role:"league_admin",franchiseKey,seasonId:match.season_id};
  const roster=await db.prepare(`SELECT 1 AS member FROM season_roster_memberships rm
    JOIN player_records p ON p.league_id=rm.league_id AND p.tmid_number=rm.tmid_number
    WHERE rm.league_id=? AND rm.season_id=? AND rm.franchise_key=?
      AND p.discord_user_id=? AND rm.status='active'
      AND rm.joined_at<=? AND (rm.left_at IS NULL OR rm.left_at>?)
    LIMIT 1`).bind(leagueId,match.season_id,franchiseKey,discordUserId,now,now).first();
  if(roster)return {ok:true,role:"roster_member",franchiseKey,seasonId:match.season_id};
  const assignments=await getActiveFranchiseAssignments(db,leagueId,discordUserId,now);
  if(assignments.some(a=>a.franchiseKey===franchiseKey&&["gm","agm","captain"].includes(a.position)))
    return {ok:true,role:"franchise_staff",franchiseKey,seasonId:match.season_id};
  return {ok:false,reason:"not_on_submitting_team"};
}
// All real submission transports MUST call this receipt creator rather than
// inserting direct D1 receipts or accepting a client-declared source franchise.
export async function createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId,franchiseKey,filename,source="manual",originalGuildId,originalChannelId,originalMessageId,originalAttachmentId,retryKey}) {
  if(source!=="manual"&&source!=="recorder")throw new TypeError("invalid_submission_source");
  const access=await authorizeReplaySubmission(db,{leagueId,matchId,discordUserId,franchiseKey});
  if(!access.ok)return {ok:false,reason:access.reason};
  if(typeof filename!=="string"||!filename.trim()||filename.length>255)
    return {ok:false,reason:"invalid_filename"};
  if(source==="manual"){
    if(!originalGuildId||!originalChannelId||!originalMessageId||!originalAttachmentId)
      return {ok:false,reason:"missing_evidence_provenance"};
  }else{
    // Recorder evidence has no Discord attachment. Reject invented provenance.
    if([originalGuildId,originalChannelId,originalMessageId,originalAttachmentId].some(v=>v!=null))
      return {ok:false,reason:"unexpected_discord_provenance"};
    originalGuildId=originalChannelId=originalMessageId=originalAttachmentId=null;
  }
  // Manual interactions use the signed Discord event identity. Recorder callers must
  // supply a stable client UUID after authenticating the actor independently.
  const key=source==="manual"?JSON.stringify([originalGuildId,originalMessageId,originalAttachmentId]):typeof retryKey==="string"?retryKey.toLowerCase():null;
  if(source==="recorder"&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key??""))
    return {ok:false,reason:"invalid_retry_identity"};
  const lookup=()=>db.prepare(`SELECT submission_id,match_id,submitting_franchise_key,original_filename,
    original_discord_guild_id,original_discord_channel_id,original_discord_message_id,original_discord_attachment_id
    FROM match_replay_submissions WHERE league_id=? AND source=? AND submitting_discord_id=? AND retry_key=?`)
    .bind(leagueId,source,discordUserId,key).first();
  const result=row=>{
    if(row.match_id!==matchId||row.submitting_franchise_key!==franchiseKey||row.original_filename!==filename||
      row.original_discord_guild_id!==originalGuildId||row.original_discord_channel_id!==originalChannelId||
      row.original_discord_message_id!==originalMessageId||row.original_discord_attachment_id!==originalAttachmentId)
      return {ok:false,reason:"retry_identity_conflict"};
    return {ok:true,submissionId:row.submission_id,creditedFranchiseKey:franchiseKey,role:access.role};
  };
  const existing=await lookup();
  if(existing)return result(existing);
  const submissionId=crypto.randomUUID(),now=Math.floor(Date.now()/1000);
  await db.prepare(`INSERT INTO match_replay_submissions
    (submission_id,league_id,match_id,source,submitting_discord_id,submitting_franchise_key,
     original_filename,original_discord_guild_id,original_discord_channel_id,
     original_discord_message_id,original_discord_attachment_id,status,created_at,updated_at,retry_key,recovery_due_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,'received',?,?,?,?)
     ON CONFLICT(league_id,source,submitting_discord_id,retry_key) WHERE retry_key IS NOT NULL DO NOTHING`)
    .bind(submissionId,leagueId,matchId,source,discordUserId,franchiseKey,filename,
      originalGuildId,originalChannelId,originalMessageId,originalAttachmentId,now,now,key,now+900).run();
  const saved=await lookup();
  if(!saved)throw new Error("receipt_insert_not_confirmed");
  return result(saved);
}
