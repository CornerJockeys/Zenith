// Internal coordinator only. No public endpoint or automatic publication.
import { getLatestMatchVerificationSnapshot } from "./match-verification-snapshots.js";
import { verifyParsedMatch } from "./match-verifier.js";
import { reconcileMatchSubmissions } from "./match-submission-reconciliation.js";
import { recordMatchVerificationCase } from "./match-verification-cases.js";

export async function evaluateMatchSubmissions(db,{leagueId,matchId,submissions,persist=false}) {
  if(!db)throw new TypeError("database_required");
  if(!Array.isArray(submissions))throw new TypeError("invalid_submissions");
  const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
  if(!snapshot)return {status:"blocked",reason:"locked_verification_snapshot_missing",stored:false};
  const home=snapshot.match?.homeTeamKey,away=snapshot.match?.awayTeamKey;
  if(!home||!away)return {status:"blocked",reason:"match_teams_missing",stored:false};
  const reconciliation=reconcileMatchSubmissions(submissions,home,away);
  // Choose the first valid home-team recording when possible; never privilege an
  // uncredited upload. If it disagrees with any other upload, reconciliation blocks.
  const primary=submissions.find(s=>s.submittingFranchiseKey===home&&s.archived!==false&&s.parsed?.maps) ??
    submissions.find(s=>s.submittingFranchiseKey===away&&s.archived!==false&&s.parsed?.maps);
  if(!primary)return {status:"blocked",reason:"no_parsed_match_evidence",reconciliation,stored:false};
  const receipts=submissions.map(s=>({
    submittingFranchiseKey:s.submittingFranchiseKey,
    status:s.status,archived:s.archived,
  }));
  const verification=verifyParsedMatch(primary.parsed,snapshot,receipts);
  const findings=[...verification.findings,...reconciliation.findings];
  const status=findings.some(f=>f.severity==="block")?"blocked":findings.length?"review":"pass";
  // Never persist in development previews. Invoker must explicitly opt into D1 writes.
  if(!persist)return {status,verification,reconciliation,stored:false};
  const recorded=await recordMatchVerificationCase(db,{leagueId,matchId,verification,reconciliation});
  return {status,verification,reconciliation,stored:true,case:recorded};
}
