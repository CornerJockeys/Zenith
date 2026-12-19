import { refreshSubmissionTiming } from "./submission-timing.js";
import { getActiveFranchiseAssignments, assignmentCoversScope } from "./franchise-access.js";

// Explicit no-claim value lies outside the recorder franchise-key grammar.
export const UNCREDITED_CLAIM="@uncredited";

export async function authorizeReplaySubmission(db,{leagueId,matchId,discordUserId,franchiseKey,now=Math.floor(Date.now()/1000)}) {
  if(!db||!leagueId||!matchId||!discordUserId||!franchiseKey) return {ok:false,reason:"invalid_request"};
  const match=await db.prepare("SELECT season_id,division,home_team_key,away_team_key,status,schedule_version FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  if(!match)return {ok:false,reason:"match_not_found"};
  const player=await db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND discord_user_id=?").bind(leagueId,discordUserId).first();
  if(!player)return {ok:false,reason:"registered_player_required"};
  const accepted={ok:true,role:"registered_player",tmidNumber:Number(player.tmid_number),seasonId:match.season_id,scheduleVersion:Number(match.schedule_version),creditedFranchiseKey:null};
  if(franchiseKey===UNCREDITED_CLAIM||match.status==="cancelled"||(franchiseKey!==match.home_team_key&&franchiseKey!==match.away_team_key))return accepted;
  const roster=await db.prepare(`SELECT 1 AS member FROM season_roster_memberships rm
    JOIN player_records p ON p.league_id=rm.league_id AND p.tmid_number=rm.tmid_number
    WHERE rm.league_id=? AND rm.season_id=? AND rm.franchise_key=?
      AND p.discord_user_id=? AND rm.status='active'
      AND rm.joined_at<=? AND (rm.left_at IS NULL OR rm.left_at>?)
    LIMIT 1`).bind(leagueId,match.season_id,franchiseKey,discordUserId,now,now).first();
  if(roster)return {...accepted,role:"roster_member",creditedFranchiseKey:franchiseKey};
  const assignments=await getActiveFranchiseAssignments(db,leagueId,discordUserId,now);
  if(assignments.some(a=>assignmentCoversScope(a,franchiseKey,match.season_id,match.division)))
    return {...accepted,role:"franchise_staff",creditedFranchiseKey:franchiseKey};
  return accepted;
}
// All real submission transports MUST call this receipt creator rather than
// inserting direct D1 receipts or accepting a client-declared source franchise.
export async function createAuthorizedReplayReceipt(db,{leagueId,matchId,discordUserId,franchiseKey,filename,source="manual",originalGuildId,originalChannelId,originalMessageId,originalAttachmentId,retryKey,receivedAt=Math.floor(Date.now()/1000)}) {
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
  const lookup=()=>db.prepare(`SELECT submission_id,match_id,submitting_franchise_key,credited_franchise_key,original_filename,
    original_discord_guild_id,original_discord_channel_id,original_discord_message_id,original_discord_attachment_id
    FROM match_replay_submissions WHERE league_id=? AND source=? AND submitting_discord_id=? AND retry_key=?`)
    .bind(leagueId,source,discordUserId,key).first();
  const result=row=>{
    if(row.match_id!==matchId||row.submitting_franchise_key!==franchiseKey||row.original_filename!==filename||
      row.original_discord_guild_id!==originalGuildId||row.original_discord_channel_id!==originalChannelId||
      row.original_discord_message_id!==originalMessageId||row.original_discord_attachment_id!==originalAttachmentId)
      return {ok:false,reason:"retry_identity_conflict"};
    return {ok:true,submissionId:row.submission_id,creditedFranchiseKey:row.credited_franchise_key,role:access.role};
  };
  const existing=await lookup();
  if(existing)return result(existing);
  const submissionId=crypto.randomUUID(),now=Math.floor(Date.now()/1000);
  await db.prepare(`INSERT INTO match_replay_submissions
    (submission_id,league_id,match_id,source,submitting_discord_id,submitting_franchise_key,
     original_filename,original_discord_guild_id,original_discord_channel_id,
     original_discord_message_id,original_discord_attachment_id,status,created_at,updated_at,retry_key,recovery_due_at,provenance_version,submitting_tmid_number,credited_franchise_key,receipt_schedule_version)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,'received',?,?,?,?,1,?,?,? WHERE EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_version=?)
     ON CONFLICT(league_id,source,submitting_discord_id,retry_key) WHERE retry_key IS NOT NULL DO NOTHING`)
    .bind(submissionId,leagueId,matchId,source,discordUserId,franchiseKey,filename,
      originalGuildId,originalChannelId,originalMessageId,originalAttachmentId,receivedAt,now,key,now+900,access.tmidNumber,access.creditedFranchiseKey,access.scheduleVersion,leagueId,matchId,access.scheduleVersion).run();
  const saved=await lookup();
  if(!saved)throw new Error("receipt_insert_not_confirmed");
  await refreshSubmissionTiming(db,{leagueId,matchId});
  return result(saved);
}
