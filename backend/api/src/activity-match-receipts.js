// Owner-only index; never infer current team authorization from receipt ownership.
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
export async function readActivityMatchReceipts(db,a){
 if(!key(a.leagueId)||!key(a.matchId)||!Number.isSafeInteger(a.tmidNumber)||a.tmidNumber<1||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||a.environment!=="production")throw Error("invalid_match_receipt_scope");
 const owner=()=>db.prepare("SELECT 1 AS ok FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(a.leagueId,a.tmidNumber,a.discordUserId).first();
 if(!await owner())throw Error("registered_player_required");
 const read=async()=> (await db.prepare(`SELECT r.submission_id AS receipt_id,r.created_at AS received_at
 FROM match_replay_submissions r JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.submitting_tmid_number
 WHERE r.league_id=? AND r.match_id=? AND r.provenance_version=1 AND r.submitting_tmid_number=? AND r.submitting_discord_id=? AND p.discord_user_id=?
 ORDER BY r.created_at DESC,r.submission_id DESC LIMIT 11`).bind(a.leagueId,a.matchId,a.tmidNumber,a.discordUserId,a.discordUserId).all()).results??[];
 const rows=await read();
 if(rows.some(r=>!key(r.receipt_id)||!Number.isSafeInteger(r.received_at)||r.received_at<1)||JSON.stringify(rows)!==JSON.stringify(await read())||!await owner())throw Error("receipt_status_context_changed");
 return {schema:"zenith.activity-match-receipts.v1",sessionId:a.matchId,truncated:rows.length>10,receipts:rows.slice(0,10).map(r=>({receiptId:r.receipt_id,receivedAt:r.received_at}))};
}
