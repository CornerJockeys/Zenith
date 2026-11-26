// Explicit publication gate used by the authorized Activity admin route.
// It never accepts a caller-generated scoreboard as authoritative.
import { evaluateStoredMatchSubmissions } from "./match-submission-processing.js";
import { storeDerivedMatchJson, readDerivedJson } from "./replay-derived-storage.js";
import { getLatestMatchVerificationSnapshot } from "./match-verification-snapshots.js";

export async function publishVerifiedMatch(db,{leagueId,matchId,actorTmidNumber,expectedRevision,bucket}) {
  if(!db)throw new TypeError("database_required");
  if(!leagueId||!matchId||!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1)
    throw new TypeError("invalid_publication_request");
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1)throw new TypeError("invalid_case_revision");
  const admin=await db.prepare(`SELECT 1 AS allowed FROM league_admins
    WHERE league_id=? AND tmid_number=? AND status='active'`).bind(leagueId,actorTmidNumber).first();
  if(!admin)throw new Error("league_admin_required");
  const current=await db.prepare(`SELECT case_id,status,revision,config_version,staff_inbox_item_id,input_revision
    FROM match_verification_cases WHERE league_id=? AND match_id=?`).bind(leagueId,matchId).first();
  if(!current||current.status!=="pass"||Number(current.revision)!==expectedRevision)
    throw new Error("passing_verification_case_required");
  if(current.staff_inbox_item_id)throw new Error("verification_requires_staff_resolution");
  const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
  if(!snapshot||snapshot.version!==current.config_version)
    throw new Error("verification_configuration_changed");
  // Re-evaluate current parsed records rather than trusting a stale passing case.
  const fresh=await evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:false,bucket});
  if(fresh.status!=="pass"||current.input_revision==null||fresh.inputRevision!==Number(current.input_revision)||!fresh.primarySubmissionId)throw new Error("verification_changed_before_publication");
  const match=await db.prepare(`SELECT status FROM matches WHERE league_id=? AND match_id=?`)
    .bind(leagueId,matchId).first();
  if(match?.status!=="played")throw new Error("match_not_confirmed_played");
  const evidence=await db.prepare(`SELECT p.parsed_json,p.parsed_object_key,p.parsed_sha256,s.submission_id
    FROM match_replay_submissions s JOIN match_replay_parsed p ON p.submission_id=s.submission_id
    WHERE s.league_id=? AND s.match_id=? AND s.submission_id=? AND s.provenance_version=1 AND s.credited_franchise_key IS NOT NULL
      AND s.status='parsed' AND (s.raw_object_key IS NOT NULL OR s.dump_discord_message_id IS NOT NULL)
    ORDER BY s.created_at,s.submission_id LIMIT 1`).bind(leagueId,matchId,fresh.primarySubmissionId).first();
  if(!evidence)throw new Error("publishable_evidence_missing");
  const parsed=await readDerivedJson(bucket,{key:evidence.parsed_object_key,sha256:evidence.parsed_sha256,legacyJson:evidence.parsed_json});
  if(!parsed?.maps)throw new Error("publishable_evidence_missing");
  // This record exposes derived map and scoring round detail; standings projection comes later.
  const result={
    schema:"zenith.published-match.v1",matchId,seasonId:snapshot.match.seasonId,
    teams:{home:snapshot.match.homeTeamKey,away:snapshot.match.awayTeamKey},
    configVersion:snapshot.version,sourceSubmissionId:evidence.submission_id,
    maps:parsed.maps.map(m=>({uid:m.uid,name:m.name,finalTeamScores:m.finalTeamScores,
      rounds:m.rounds.filter(r=>r.kind==="scoring")})),
  };
  const stored=await storeDerivedMatchJson(bucket,{leagueId,seasonId:snapshot.match.seasonId,matchId,kind:"published",id:String(expectedRevision),value:result});
  const now=Math.floor(Date.now()/1000);
  // Database-level conditions prevent publication if the case or match status changed.
  const written=await db.prepare(`INSERT INTO match_publications
    (publication_id,league_id,match_id,verification_case_id,verification_revision,config_version,result_json,published_at,result_object_key,result_sha256)
    SELECT ?,?,?,c.case_id,c.revision,c.config_version,'{}',?,?,?
    FROM match_verification_cases c JOIN matches m ON m.league_id=c.league_id AND m.match_id=c.match_id
    WHERE c.league_id=? AND c.match_id=? AND c.status='pass'
      AND c.revision=? AND c.config_version=?
      AND c.staff_inbox_item_id IS NULL AND m.status='played'
      AND c.input_revision=? AND m.verification_input_revision=c.input_revision
    ON CONFLICT(league_id,match_id) DO NOTHING`)
    .bind(crypto.randomUUID(),leagueId,matchId,now,stored.key,stored.sha256,leagueId,matchId,expectedRevision,snapshot.version,fresh.inputRevision).run();
  if(Number(written.meta?.changes??0)!==1)throw new Error("already_published_or_conditions_changed");
  return {matchId,status:"published",verificationRevision:expectedRevision,mapCount:result.maps.length};
}
