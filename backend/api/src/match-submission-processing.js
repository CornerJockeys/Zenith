import { adaptRecorderSession } from "./recorder-session-adapter.js";
// The bot/recorder adapters supply already authenticated submission provenance.
// All raw uploads remain in Discord; D1 contains receipts and derived JSON only.
import { parseMatchExport } from "./match-export-parser.js";
import { evaluateMatchSubmissions } from "./match-verification-pipeline.js";

export async function processStructuredReplaySubmission(db,{leagueId,matchId,submissionId,exportData,parserConfig={}}) {
  if(!db)throw new TypeError("database_required");
  if(!leagueId||!matchId||!submissionId)throw new TypeError("submission_identity_required");
  const receipt=await db.prepare(`SELECT submission_id, status FROM match_replay_submissions
    WHERE league_id=? AND match_id=? AND submission_id=?`).bind(leagueId,matchId,submissionId).first();
  if(!receipt)throw new Error("submission_receipt_not_found");
  // Parsing is deterministic and operates before any D1 mutation.
  const normalized=exportData?.schemaVersion===1&&exportData?.session ? adaptRecorderSession(exportData) : exportData;
  const parsed=parseMatchExport(normalized,parserConfig);
  const now=Math.floor(Date.now()/1000);
  await db.prepare(`INSERT INTO match_replay_parsed
    (submission_id,league_id,match_id,parser_version,parsed_json,parsed_at)
    VALUES(?,?,?,?,?,?)
    ON CONFLICT(submission_id) DO UPDATE SET
      parser_version=excluded.parser_version,parsed_json=excluded.parsed_json,parsed_at=excluded.parsed_at`)
    .bind(submissionId,leagueId,matchId,parsed.format,JSON.stringify(parsed),now).run();
  await db.prepare(`UPDATE match_replay_submissions SET status='parsed',error_code=NULL,updated_at=?
    WHERE league_id=? AND match_id=? AND submission_id=?`).bind(now,leagueId,matchId,submissionId).run();
  return {submissionId,matchId,parserVersion:parsed.format,mapCount:parsed.maps.length,warnings:parsed.warnings};
}

export async function evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist=false}) {
  if(!db)throw new TypeError("database_required");
  const rows=await db.prepare(`SELECT s.submission_id,s.submitting_franchise_key,s.status,
    s.content_sha256,s.dump_discord_message_id,p.parsed_json
    FROM match_replay_submissions s
    LEFT JOIN match_replay_parsed p ON p.submission_id=s.submission_id
    WHERE s.league_id=? AND s.match_id=?
    ORDER BY s.created_at,s.submission_id`).bind(leagueId,matchId).all();
  const submissions=(rows.results??[]).map(row=>({
    submissionId:row.submission_id,submittingFranchiseKey:row.submitting_franchise_key,
    status:row.status,archived:row.dump_discord_message_id!=null,
    contentSha256:row.content_sha256,
    parsed:row.parsed_json?JSON.parse(row.parsed_json):null,
  }));
  return evaluateMatchSubmissions(db,{leagueId,matchId,submissions,persist});
}
