// Authenticated adapters supply receipt provenance. New derived evidence lives in R2.
import { refreshSubmissionTiming } from "./submission-timing.js";
import { parseMatchExport } from "./match-export-parser.js";
import { evaluateMatchSubmissions } from "./match-verification-pipeline.js";
import { storeDerivedMatchJson, readDerivedJson } from "./replay-derived-storage.js";

export async function processStructuredReplaySubmission(db,{leagueId,matchId,submissionId,exportData,parserConfig={},bucket}) {
  if(!db)throw new TypeError("database_required");
  if(!leagueId||!matchId||!submissionId)throw new TypeError("submission_identity_required");
  const receipt=await db.prepare(`SELECT s.submission_id,s.status,s.raw_object_key,m.season_id
    FROM match_replay_submissions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id
    WHERE s.league_id=? AND s.match_id=? AND s.submission_id=?`).bind(leagueId,matchId,submissionId).first();
  if(!receipt)throw new Error("submission_receipt_not_found");
  const parsed=parseMatchExport(exportData,parserConfig);
  if(!receipt.raw_object_key)throw new Error("raw_evidence_required");
  const stored=await storeDerivedMatchJson(bucket,{leagueId,seasonId:receipt.season_id,matchId,kind:"parsed",id:submissionId,value:parsed});
  const now=Math.floor(Date.now()/1000);
  await db.batch([
    db.prepare(`INSERT INTO match_replay_parsed
      (submission_id,league_id,match_id,parser_version,parsed_json,parsed_at,parsed_object_key,parsed_sha256)
      VALUES(?,?,?,?,'{}',?,?,?)
      ON CONFLICT(submission_id) DO UPDATE SET
        parser_version=excluded.parser_version,parsed_json='{}',parsed_at=excluded.parsed_at,
        parsed_object_key=excluded.parsed_object_key,parsed_sha256=excluded.parsed_sha256
      WHERE match_replay_parsed.parsed_object_key IS NOT excluded.parsed_object_key
         OR match_replay_parsed.parsed_sha256 IS NOT excluded.parsed_sha256`)
      .bind(submissionId,leagueId,matchId,parsed.format,now,stored.key,stored.sha256),
    db.prepare(`UPDATE match_replay_submissions SET status='parsed',error_code=NULL,updated_at=?
      WHERE league_id=? AND match_id=? AND submission_id=? AND (status!='parsed' OR error_code IS NOT NULL)`)
      .bind(now,leagueId,matchId,submissionId)
  ]);
  return {submissionId,matchId,parserVersion:parsed.format,mapCount:parsed.maps.length,warnings:parsed.warnings};
}

export async function evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist=false,bucket}) {
  if(!db)throw new TypeError("database_required");
  if(persist)await refreshSubmissionTiming(db,{leagueId,matchId});
  const rows=await db.prepare(`SELECT s.submission_id,s.submitting_franchise_key,s.credited_franchise_key,s.provenance_version,s.submitting_discord_id,s.timing_status,s.status,
    s.content_sha256,s.dump_discord_message_id,s.raw_object_key,p.parsed_json,p.parsed_object_key,p.parsed_sha256
    FROM match_replay_submissions s
    LEFT JOIN match_replay_parsed p ON p.submission_id=s.submission_id
    WHERE s.league_id=? AND s.match_id=?
    ORDER BY s.created_at,s.submission_id`).bind(leagueId,matchId).all();
  const submissions=[];
  for(const row of rows.results??[]){
    // A referenced object missing or corrupted must never be replaced by legacy JSON.
    const parsed=await readDerivedJson(bucket,{key:row.parsed_object_key,sha256:row.parsed_sha256,legacyJson:row.parsed_json});
    const archived=row.raw_object_key?Boolean(bucket&&await bucket.head(row.raw_object_key)):row.dump_discord_message_id!=null;
    submissions.push({submissionId:row.submission_id,submittingFranchiseKey:row.provenance_version===1?row.credited_franchise_key:row.submitting_franchise_key,
      claimedFranchiseKey:row.submitting_franchise_key,actorId:row.submitting_discord_id,provenanceVersion:row.provenance_version,timingStatus:row.timing_status,
      status:row.status,archived,contentSha256:row.content_sha256,parsed:row.status==="parsed"?parsed:null});
  }
  return evaluateMatchSubmissions(db,{leagueId,matchId,submissions,persist});
}
