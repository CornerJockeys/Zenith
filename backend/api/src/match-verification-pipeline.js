import {getLatestMatchVerificationSnapshot} from "./match-verification-snapshots.js";
import {verifyParsedMatch} from "./match-verifier.js";
import {reconcileMatchSubmissions,verificationStatus} from "./match-submission-reconciliation.js";
import {recordMatchVerificationCase} from "./match-verification-cases.js";

export async function evaluateMatchSubmissions(db,{leagueId,matchId,submissions,persist=false,inputRevision,additionalFindings=[]}){
 if(!db)throw new TypeError("database_required");
 if(!Array.isArray(submissions))throw new TypeError("invalid_submissions");
 const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
 const home=snapshot?.match?.homeTeamKey,away=snapshot?.match?.awayTeamKey;
 const reconciliation=home&&away?reconcileMatchSubmissions(submissions,home,away):{schema:"zenith.reconciliation.v2",status:"blocked",findings:[],creditedTeams:[],creditedSubmissionIds:[],receipts:submissions.map(s=>({submissionId:s.submissionId,team:s.submittingFranchiseKey??null,timingStatus:s.timingStatus??null,integrity:s.integrity??null}))};
 const primary=submissions.find(s=>reconciliation.creditedSubmissionIds.includes(s.submissionId)&&s.submittingFranchiseKey===home)??submissions.find(s=>reconciliation.creditedSubmissionIds.includes(s.submissionId));
 const reason=!snapshot?"locked_verification_snapshot_missing":!home||!away?"match_teams_missing":!primary?"no_parsed_match_evidence":null;
 const verification=reason?{schema:"zenith.verification.v1",matchId,configVersion:snapshot?.version??null,status:"blocked",findings:[{code:reason,severity:"block"}]}:
 verifyParsedMatch(primary.parsed,snapshot,submissions.filter(s=>reconciliation.creditedSubmissionIds.includes(s.submissionId)));
 verification.findings.push(...additionalFindings);
 verification.status=verificationStatus(verification.findings);
 const status=verificationStatus([...verification.findings,...reconciliation.findings]);
 const result={status,...(reason?{reason}:{}),verification,reconciliation,inputRevision:inputRevision??null,primarySubmissionId:primary?.submissionId??null,stored:false};
 if(!persist)return result;
 const recorded=await recordMatchVerificationCase(db,{leagueId,matchId,verification,reconciliation,inputRevision});
 return {...result,stored:true,case:recorded};
}
