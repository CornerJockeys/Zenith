import {readCorrectionReview} from "./competition-corrections.js";
import {evaluateStoredMatchSubmissions,readVerifiedMatchReceiptBytes} from "./match-submission-processing.js";
import {getLatestMatchVerificationSnapshot} from "./match-verification-snapshots.js";
import {hasCurrentStaffResolution} from "./match-verification-staff.js";
import {parseMatchEvidence} from "./match-export-parser.js";
import {readDerivedJson,storeDerivedMatchJson} from "./replay-derived-storage.js";
const fail=x=>{throw Error(x)};
const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,"0")).join("");
const sha=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
async function prepare(db,bucket,a){
 const {leagueId,targetId:matchId,actorTmidNumber}=a;
 const view=await readCorrectionReview(db,{...a,targetKind:"match"});
 if(!view.replacementAvailable)fail("replacement_hold_required");
 const eventId=JSON.parse(view.sourceContext)[2];
 const original=await db.prepare("SELECT e.*,p.config_version,p.publication_id,p.result_sha256 FROM league_competition_events e JOIN match_publications p ON p.league_id=e.league_id AND p.match_id=e.match_id AND p.publication_id=e.source_id WHERE e.league_id=? AND e.match_id=? AND e.event_id=? AND e.scope_origin='at_source'").bind(leagueId,matchId,eventId).first();
 const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
 if(!original||!snapshot||snapshot.version!==original.config_version||snapshot.match?.scheduleVersion!==original.schedule_version||snapshot.match?.scheduledStartAt!==original.scheduled_start_at||snapshot.match?.stage!==original.stage||snapshot.match?.roundKey!==original.round_key||snapshot.match?.division!==original.fixture_division||snapshot.match?.seasonId!==original.season_id||snapshot.match?.homeTeamKey!==original.home_team_key||snapshot.match?.awayTeamKey!==original.away_team_key)fail("replacement_historical_scope_unconfirmed");
 const fresh=await evaluateStoredMatchSubmissions(db,{leagueId,matchId,bucket,persist:false,adjudicationSelection:a.adjudicationSelection??null});
 const selected=fresh.adjudication?.selected??fresh,adjudicated=!!fresh.adjudication;
 const c=await db.prepare("SELECT * FROM match_verification_cases WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(selected.status!=="pass"||fresh.sourceGeneration!==view.generation||!selected.primarySubmissionId)fail("replacement_passing_verification_required");
 if(adjudicated){
  if(!["blocked","review"].includes(fresh.status)||!fresh.reconciliation.findings.some(x=>["parsed_replay_disagreement","uncredited_replay_disagreement"].includes(x.code)))fail("replacement_adjudication_disagreement_required");
  if(snapshot.players?.some(p=>p.tmidNumber===actorTmidNumber)||fresh.adjudication.receiptFacts.some(r=>r.actorId===String(actorTmidNumber)))fail("replacement_independent_reviewer_required");
  if(fresh.verification.findings.some(x=>["review","block"].includes(x.severity))||fresh.reconciliation.findings.some(x=>["review","block"].includes(x.severity)&&!["parsed_replay_disagreement","uncredited_replay_disagreement"].includes(x.code)))fail("replacement_adjudication_other_findings_unresolved");
 }
 if(!c||c.status!==fresh.status||c.input_revision!==fresh.inputRevision||c.config_version!==snapshot.version)fail("replacement_case_refresh_required");
 if(adjudicated&&!c.staff_inbox_item_id)fail("replacement_case_refresh_required");
 if(c.staff_inbox_item_id&&!await hasCurrentStaffResolution(db,leagueId,matchId,c.revision,c.input_revision))fail("replacement_passing_verification_required");
 const row=await db.prepare("SELECT s.*,p.parsed_sha256,p.parsed_object_key FROM match_replay_submissions s JOIN match_replay_parsed p ON p.submission_id=s.submission_id WHERE s.league_id=? AND s.match_id=? AND s.submission_id=? AND s.status='parsed' AND s.provenance_version=1").bind(leagueId,matchId,selected.primarySubmissionId).first();
 if(!row||!sha(row.content_sha256)||!sha(row.parsed_sha256))fail("replacement_evidence_unconfirmed");
 const evidence=await readVerifiedMatchReceiptBytes(bucket,row,{leagueId,matchId,seasonId:original.season_id});
 if(evidence.integrity!=="verified")fail("replacement_evidence_unconfirmed");
 const raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(evidence.bytes)),derived=await readDerivedJson(bucket,{key:row.parsed_object_key,sha256:row.parsed_sha256});
 if((raw.matchId!=null&&raw.matchId!==matchId)||(raw.sessionId!=null&&raw.sessionId!==matchId)||derived?.format!=="zenith.match-export.v2")fail("replacement_evidence_unconfirmed");
 const first=derived.maps[0],parserConfig=first?.expectedParticipantsSource==="configured"?{expectedParticipants:first.expectedParticipants}:first?.expectedParticipantsSource==="team_configuration"?{teamSize:first.expectedParticipants/2,teamCount:2}:{};
 const parsed=parseMatchEvidence(raw,parserConfig);
 if(await hash(parsed)!==row.parsed_sha256)fail("replacement_evidence_unconfirmed");
 const revision=(view.activeReplacement?.revision??0)+1,previousSourceId=view.activeReplacement?.replacement_id??original.publication_id;
 const result={schema:"zenith.published-match.v1",matchId,seasonId:original.season_id,teams:{home:original.home_team_key,away:original.away_team_key},configVersion:snapshot.version,sourceSubmissionId:row.submission_id,sourceRawSha256:row.content_sha256,publicationMethod:adjudicated?"administrative_push":"normal",executionMode:"staff",parserVersion:parsed.format,resultRevision:revision,previousSourceId,originalSourceId:original.publication_id,maps:parsed.maps.map((m,mapIndex)=>({mapIndex,uid:m.uid,name:m.name,finalTeamScores:m.finalTeamScores,finalPodium:m.finalPodium??null,rounds:m.rounds.filter(r=>r.kind==="scoring")}))};
 if(!result.maps.some(m=>m.rounds.some(r=>r.players?.length)))fail("replacement_evidence_unconfirmed");
 const preview={schema:"zenith.match-replacement-preview.v1",leagueId,matchId,actorTmidNumber,eventId,revision,previousSourceId,originalSourceId:original.publication_id,holdRevision:view.revision,generation:view.generation,sourceContext:view.sourceContext,verificationCaseId:c.case_id,verificationRevision:c.revision,configVersion:c.config_version,inputRevision:c.input_revision,sourceSubmissionId:row.submission_id,rawSha256:row.content_sha256,parsedSha256:row.parsed_sha256,resultSha256:await hash(result),reconciliation:fresh.reconciliation,verification:fresh.verification,verifierStatus:fresh.status,publicationMethod:result.publicationMethod,...(adjudicated?{adjudication:fresh.adjudication}:{})};
 return {preview,previewHash:await hash(preview),result};
}
export async function previewMatchReplacement(db,bucket,a){
 const p=await prepare(db,bucket,a);return {ready:true,preview:p.preview,previewHash:p.previewHash,result:p.result};
}
export async function publishMatchReplacement(db,bucket,a){
 const i=a.input;
 // Auth checked before retry or returning any private source details.
 await readCorrectionReview(db,{...a,targetKind:"match"});
 if(i?.confirm!==true||!sha(i.previewHash)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_replacement_confirmation");
 const reason=i.reason.trim();
 const existing=()=>db.prepare("SELECT * FROM match_result_replacements WHERE league_id=? AND match_id=? AND actor_tmid_number=? AND preview_sha256=?").bind(a.leagueId,a.targetId,a.actorTmidNumber,i.previewHash).first();
 const retry=old=>{if(old.reason!==reason)fail("replacement_context_changed");return old;};
 const prior=await existing();if(prior)return retry(prior);
 const p=await prepare(db,bucket,{...a,adjudicationSelection:i.adjudicationSelection??null}),v=p.preview;if(p.previewHash!==i.previewHash)fail("replacement_context_changed");
 const artifact=await storeDerivedMatchJson(bucket,{leagueId:v.leagueId,seasonId:p.result.seasonId,matchId:v.matchId,kind:"published",id:"replacement-"+v.revision,value:p.result});
 if(artifact.sha256!==v.resultSha256)fail("replacement_context_changed");
 await readDerivedJson(bucket,{key:artifact.key,sha256:artifact.sha256});
 const id=crypto.randomUUID();
 try{
 await db.prepare("INSERT INTO match_result_replacements(replacement_id,league_id,match_id,event_id,revision,previous_source_id,hold_revision,expected_generation,source_context,verification_case_id,verification_revision,config_version,input_revision,source_submission_id,source_raw_sha256,source_parsed_sha256,result_object_key,result_sha256,preview_sha256,review_json,actor_tmid_number,reason,recorded_at,publication_method,verifier_status,adjudication_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,v.leagueId,v.matchId,v.eventId,v.revision,v.previousSourceId,v.holdRevision,v.generation,v.sourceContext,v.verificationCaseId,v.verificationRevision,v.configVersion,v.inputRevision,v.sourceSubmissionId,v.rawSha256,v.parsedSha256,artifact.key,artifact.sha256,p.previewHash,JSON.stringify(v),a.actorTmidNumber,reason,Math.floor(Date.now()/1000),v.publicationMethod,v.verifierStatus,v.adjudication?JSON.stringify(v.adjudication):null).run();
 }catch(e){const concurrent=await existing();if(concurrent)return retry(concurrent);if(/replacement_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("replacement_context_changed");throw e;}
 return retry(await existing());
}
