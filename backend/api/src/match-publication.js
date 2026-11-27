import {claimAutomaticPublicationAttempts,finishAutomaticPublicationAttempt} from "./automatic-publication-queue.js";
import {AUTO_ACCEPTED_PARSERS,automaticDeploymentEnabled,automaticPublicationBlockers} from "./automatic-publication-policy.js";
import {hasCurrentStaffResolution} from "./match-verification-staff.js";
import {isObservationOnly} from "./recorder-journal-parser.js";
// Explicit publication gate used by the authorized Activity admin route.
// It never accepts a caller-generated scoreboard as authoritative.
import { parseMatchEvidence } from "./match-export-parser.js";
import {rawReplayKey,MAX_REPLAY_BYTES} from "./replay-r2-archive.js";
import { evaluateStoredMatchSubmissions,verifyMatchReceiptBytes } from "./match-submission-processing.js";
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
  if(current.staff_inbox_item_id&&!await hasCurrentStaffResolution(db,leagueId,matchId,expectedRevision,current.input_revision))throw new Error("verification_requires_staff_resolution");
  const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
  if(!snapshot||snapshot.version!==current.config_version)
    throw new Error("verification_configuration_changed");
  // Re-evaluate current parsed records rather than trusting a stale passing case.
  const fresh=await evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:false,bucket});
  if(fresh.status!=="pass"||current.input_revision==null||fresh.inputRevision!==Number(current.input_revision)||!fresh.primarySubmissionId)throw new Error("verification_changed_before_publication");
  const match=await db.prepare(`SELECT status,scheduled_start_at FROM matches WHERE league_id=? AND match_id=?`)
    .bind(leagueId,matchId).first();
  if(!["scheduled","played"].includes(match?.status)||match.scheduled_start_at==null||Number(match.scheduled_start_at)>Math.floor(Date.now()/1000))throw new Error("match_not_confirmed_played");
  const evidence=await db.prepare(`SELECT p.parsed_json,p.parsed_object_key,p.parsed_sha256,s.submission_id
    FROM match_replay_submissions s JOIN match_replay_parsed p ON p.submission_id=s.submission_id
    WHERE s.league_id=? AND s.match_id=? AND s.submission_id=? AND s.provenance_version=1 AND s.credited_franchise_key IS NOT NULL
      AND s.status='parsed' AND (s.raw_object_key IS NOT NULL OR s.dump_discord_message_id IS NOT NULL)
    ORDER BY s.created_at,s.submission_id LIMIT 1`).bind(leagueId,matchId,fresh.primarySubmissionId).first();
  if(!evidence)throw new Error("publishable_evidence_missing");
  const parsed=await readDerivedJson(bucket,{key:evidence.parsed_object_key,sha256:evidence.parsed_sha256,legacyJson:evidence.parsed_json});
  if(!parsed?.maps)throw new Error("publishable_evidence_missing");
  return commitPublication(db,{leagueId,matchId,actorTmidNumber,expectedRevision,bucket,snapshot,current,fresh,parsed,sourceSubmissionId:evidence.submission_id,method:"normal"});
}

const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,"0")).join("");
const fail=code=>{throw Error(code)};
async function requireAdmin(db,leagueId,actor){
 if(!Number.isSafeInteger(actor)||actor<1||!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actor).first())fail("league_admin_required");
}
const hardCodes=new Set(["salary_match_snapshot_stale","managed_lineup_snapshot_stale","managed_lineup_unconfirmed","managed_lineup_field_mismatch","moderation_snapshot_stale","moderation_suspended_player","moderation_clearance_unknown","calculated_permissions_snapshot_stale","season_competition_snapshot_stale","expected_room_snapshot_stale","permission_inputs_snapshot_stale","locked_verification_snapshot_missing","match_teams_missing","selected_evidence_unavailable","snapshot_match_identity_changed","match_cancelled","match_outcome_already_recorded","match_ncp_pending","verification_receipt_limit_exceeded","missing_match_config","invalid_match_teams","unversioned_configuration","missing_player_roster","missing_map_configuration","eligibility_not_configured","usage_not_configured","format_not_configured","expected_participants_unknown","cup_rules_invalid"]);
async function preparePush(db,{leagueId,matchId,actorTmidNumber,sourceSubmissionId,bucket}){
 await requireAdmin(db,leagueId,actorTmidNumber);
 if(typeof sourceSubmissionId!=="string"||! /^[A-Za-z0-9._:-]{1,120}$/.test(sourceSubmissionId))fail("invalid_source_receipt");
 const current=await db.prepare("SELECT * FROM match_verification_cases WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
 const fresh=await evaluateStoredMatchSubmissions(db,{leagueId,matchId,bucket,selectedSubmissionId:sourceSubmissionId});
 const findings=[...(fresh.verification?.findings??[]),...(fresh.reconciliation?.findings??[])];
 const blockers=findings.filter(f=>hardCodes.has(f.code)||f.submissionId===sourceSubmissionId&&["recording_match_identity_mismatch","recording_session_context_mismatch","recording_room_observations_conflict","recording_server_login_mismatch"].includes(f.code)).map(f=>f.code);
 const match=await db.prepare("SELECT status,scheduled_start_at,season_id,verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match||!["scheduled","played"].includes(match.status)||match.scheduled_start_at==null||Number(match.scheduled_start_at)>Math.floor(Date.now()/1000))blockers.push("match_not_publishable");
 if(await db.prepare("SELECT 1 AS found FROM match_publications WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first())blockers.push("already_published");
 if(!current||Number(current.input_revision)!==fresh.inputRevision||current.config_version!==snapshot?.version)blockers.push("verification_case_refresh_required");
 if(!snapshot||fresh.primarySubmissionId!==sourceSubmissionId)blockers.push("selected_evidence_unavailable");
 let parsed=null,sourceHash=null,derivedHash=null;
 if(snapshot&&fresh.primarySubmissionId===sourceSubmissionId){
  const row=await db.prepare(`SELECT s.*,p.parsed_object_key,p.parsed_sha256 FROM match_replay_submissions s JOIN match_replay_parsed p ON p.submission_id=s.submission_id WHERE s.league_id=? AND s.match_id=? AND s.submission_id=? AND s.status='parsed' AND s.provenance_version=1`).bind(leagueId,matchId,sourceSubmissionId).first();
  if(!row||await verifyMatchReceiptBytes(bucket,row,{leagueId,matchId,seasonId:match.season_id})!=="verified")blockers.push("selected_evidence_integrity_failed");
  else{
   sourceHash=row.content_sha256;derivedHash=row.parsed_sha256;
   const object=await bucket.get(rawReplayKey({leagueId,seasonId:match.season_id,sessionType:"MATCH",sessionId:matchId,receiptId:sourceSubmissionId}));
   try{
    if(!object||object.size>MAX_REPLAY_BYTES)throw Error("raw_missing");
    const bytes=await object.arrayBuffer();
    const rawHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    if(rawHash!==sourceHash||bytes.byteLength!==Number(row.raw_byte_length))throw Error("raw_mismatch");
    const raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    // Explicit client match/session identifiers must agree with receipt scope.
    if((raw.matchId!=null&&raw.matchId!==matchId)||(raw.sessionId!=null&&raw.sessionId!==matchId))blockers.push("selected_match_identity_mismatch");
    const derived=await readDerivedJson(bucket,{key:row.parsed_object_key,sha256:row.parsed_sha256,legacyJson:null});
    // Re-run the existing parser with the recorded participant-count provenance.
    const first=derived?.maps?.[0];
    const parserConfig=first?.expectedParticipantsSource==="configured"?{expectedParticipants:first.expectedParticipants}:first?.expectedParticipantsSource==="team_configuration"?{teamSize:first.expectedParticipants/2,teamCount:2}:{};
    parsed=parseMatchEvidence(raw,parserConfig);
    if(isObservationOnly(parsed))blockers.push("recorder_observation_only");
    if(await hash(parsed)!==derivedHash)blockers.push("selected_evidence_requires_reprocessing");
    if(!parsed.maps.length||!parsed.maps.some(m=>m.rounds.some(r=>r.kind==="scoring"&&r.players.length)))blockers.push("selected_scoring_evidence_missing");
   }catch{blockers.push("selected_evidence_reparse_failed");parsed=null;}
  }
 }
 const latest=await db.prepare("SELECT verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(Number(latest?.verification_input_revision)!==fresh.inputRevision)fail("verification_inputs_changed");
 const preview={matchId,sourceSubmissionId,sourceHash,derivedHash,configVersion:snapshot?.version??null,expectedRevision:Number(current?.revision??0),inputRevision:fresh.inputRevision,sourceGeneration:fresh.sourceGeneration,verifierStatus:fresh.status,findings,blockers:[...new Set(blockers)]};
 return {preview:{...preview,ready:preview.blockers.length===0,previewHash:await hash(preview)},fresh,current,snapshot,parsed};
}
export async function previewAdministrativePush(db,args){return (await preparePush(db,args)).preview;}
export async function publishAdministrativePush(db,{leagueId,matchId,actorTmidNumber,bucket,input}){
 if(input?.confirm!==true||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||typeof input.previewHash!=="string")fail("invalid_push_confirmation");
 const sourceSubmissionId=input.sourceSubmissionId;
 const {preview,fresh,current,snapshot,parsed}=await preparePush(db,{leagueId,matchId,actorTmidNumber,sourceSubmissionId,bucket});
 if(!preview.ready||!parsed)fail("administrative_push_blocked");
 if(preview.previewHash!==input.previewHash||preview.expectedRevision!==input.expectedRevision)fail("verification_inputs_changed");
 return commitPublication(db,{leagueId,matchId,actorTmidNumber,bucket,expectedRevision:input.expectedRevision,snapshot,current,fresh,parsed,sourceSubmissionId,method:"administrative_push",reason:input.reason.trim(),review:preview});
}
async function commitPublication(db,{leagueId,matchId,actorTmidNumber,expectedRevision,bucket,snapshot,current,fresh,parsed,sourceSubmissionId,method,reason=null,review=null,executionMode="staff",automaticAttemptId=null}){
 if(isObservationOnly(parsed))fail("recorder_observation_only");
 const rawSource=await db.prepare("SELECT content_sha256 FROM match_replay_submissions WHERE league_id=? AND match_id=? AND submission_id=?").bind(leagueId,matchId,sourceSubmissionId).first();
 const sourceRawSha256=/^[a-f0-9]{64}$/.test(rawSource?.content_sha256??"")?rawSource.content_sha256:null;
 const result={schema:"zenith.published-match.v1",matchId,seasonId:snapshot.match.seasonId,
 teams:{home:snapshot.match.homeTeamKey,away:snapshot.match.awayTeamKey},configVersion:snapshot.version,sourceSubmissionId,sourceRawSha256,
 publicationMethod:method,executionMode,parserVersion:parsed.format,maps:parsed.maps.map((m,mapIndex)=>({mapIndex,uid:m.uid,name:m.name,finalTeamScores:m.finalTeamScores,finalPodium:m.finalPodium??null,rounds:m.rounds.filter(r=>r.kind==="scoring")}))};
 if(!result.maps.length||!result.maps.some(m=>m.rounds.some(r=>r.players?.length)))fail("publishable_evidence_missing");
 const stored=await storeDerivedMatchJson(bucket,{leagueId,seasonId:snapshot.match.seasonId,matchId,kind:"published",id:String(expectedRevision),value:result});
 await readDerivedJson(bucket,{key:stored.key,sha256:stored.sha256,legacyJson:null});
 const now=Math.floor(Date.now()/1000),publicationId=crypto.randomUUID();
 const normal=method==="normal";
 const reviewJson=JSON.stringify(review??{findings:[...(fresh.verification?.findings??[]),...(fresh.reconciliation?.findings??[])],sourceSubmissionId});
 const writes=await db.batch([
 db.prepare(`INSERT INTO match_publications(publication_id,league_id,match_id,verification_case_id,verification_revision,config_version,result_json,published_at,result_object_key,result_sha256,publication_method,source_submission_id,actor_tmid_number,input_revision,verifier_status,override_reason,review_json,execution_mode,automatic_attempt_id)
 SELECT ?,?,?,c.case_id,c.revision,c.config_version,'{}',?,?,?,?,?,?,?,?,?,?,?,?
 FROM match_verification_cases c JOIN matches m ON m.league_id=c.league_id AND m.match_id=c.match_id
 WHERE c.league_id=? AND c.match_id=? AND c.revision=? AND c.config_version=? AND c.input_revision=? AND m.verification_input_revision=c.input_revision
 AND m.status IN('scheduled','played') AND m.scheduled_start_at<=?
 AND COALESCE((SELECT generation FROM verification_config_generations g WHERE g.league_id=m.league_id),0)=?
 AND CAST((SELECT MAX(version) FROM match_verification_snapshots s WHERE s.league_id=m.league_id AND s.match_id=m.match_id) AS TEXT)=c.config_version
 AND (?='automatic' OR EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=c.league_id AND a.tmid_number=? AND a.status='active'))
 ${normal?"AND c.status='pass' AND (c.staff_inbox_item_id IS NULL OR EXISTS(SELECT 1 FROM staff_inbox_items i JOIN match_verification_staff_actions a ON a.action_id=(SELECT MAX(x.action_id) FROM match_verification_staff_actions x WHERE x.league_id=c.league_id AND x.match_id=c.match_id) WHERE i.item_id=c.staff_inbox_item_id AND i.status='resolved' AND a.action='resolve' AND a.case_revision=c.revision AND a.input_revision=c.input_revision))":""}
 ON CONFLICT(league_id,match_id) DO NOTHING`).bind(publicationId,leagueId,matchId,now,stored.key,stored.sha256,method,sourceSubmissionId,actorTmidNumber,fresh.inputRevision,fresh.status,reason,reviewJson,executionMode,automaticAttemptId,leagueId,matchId,expectedRevision,snapshot.version,fresh.inputRevision,now,fresh.sourceGeneration,executionMode,actorTmidNumber),
 db.prepare("UPDATE matches SET status='played',updated_at=? WHERE league_id=? AND match_id=? AND status='scheduled' AND EXISTS(SELECT 1 FROM match_publications WHERE publication_id=?)").bind(now,leagueId,matchId,publicationId)
 ]);
 if(Number(writes[0]?.meta?.changes??0)!==1)fail("already_published_or_conditions_changed");
 return {matchId,status:"published",publicationId,publicationMethod:method,executionMode,verifierStatus:fresh.status,verificationRevision:expectedRevision,mapCount:result.maps.length};
}

// Internal scheduled execution only. Never accepts a user-supplied actor, verdict,
// parser approval, scoreboard, or snapshot. No automatic Admin Push.
export async function attemptAutomaticMatchPublication(env,db,{leagueId,matchId,bucket,attemptId=null}){
 if(!automaticDeploymentEnabled(env))return {status:"disabled",reason:"automatic_deployment_disabled"};
 if(!AUTO_ACCEPTED_PARSERS.length)return {status:"disabled",reason:"automatic_no_accepted_parser"};
 const enabled=await db.prepare("SELECT 1 AS enabled FROM league_settings WHERE league_id=? AND setting_key='verification.auto_publish' AND setting_json='true'").bind(leagueId).first();
 if(!enabled)return {status:"disabled",reason:"automatic_league_disabled"};
 const attempt=await db.prepare("SELECT * FROM match_automatic_publication_attempts WHERE league_id=? AND match_id=? AND attempt_id=? AND state='started' AND lease_until>?").bind(leagueId,matchId,attemptId,Math.floor(Date.now()/1000)).first();
 if(!attempt)return {status:"blocked",blockers:["automatic_attempt_lease_missing"]};
 const match=await db.prepare("SELECT m.*,s.status AS season_status,EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id) AS published,EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id) AS outcome,EXISTS(SELECT 1 FROM match_ncp_cases n WHERE n.league_id=m.league_id AND n.match_id=m.match_id AND n.schedule_version=m.schedule_version AND n.status='pending') AS ncp_pending FROM matches m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id WHERE m.league_id=? AND m.match_id=?").bind(leagueId,matchId).first();
 if(!match||match.published||match.status!=="scheduled"||attempt.schedule_version!==match.schedule_version||attempt.input_revision!==match.verification_input_revision)return {status:"skipped",reason:"automatic_match_not_publishable"};
 const fresh=await evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist:true,bucket});
 const current=await db.prepare("SELECT * FROM match_verification_cases WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
 const completion=await db.prepare("SELECT * FROM current_match_completion WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 const confirmations=(await db.prepare("SELECT team_key,response,actor_tmid_number FROM match_play_confirmations WHERE league_id=? AND match_id=? AND schedule_version=?").bind(leagueId,matchId,match.schedule_version).all()).results??[];
 const receipts=(await db.prepare("SELECT s.*,p.parser_version,p.parsed_object_key,p.parsed_sha256 FROM match_replay_submissions s LEFT JOIN match_replay_parsed p ON p.submission_id=s.submission_id WHERE s.league_id=? AND s.match_id=? ORDER BY s.created_at,s.submission_id LIMIT 51").bind(leagueId,matchId).all()).results??[];
 const blockers=automaticPublicationBlockers({match,snapshot,current,fresh,completion,confirmations,receipts,now:Math.floor(Date.now()/1000),leagueEnabled:true});
 if(blockers.length)return {status:"blocked",blockers};
 // Independently reparse every receipt from the verified raw body; never trust a
 // derived file simply because its own hash is valid.
 let selected=null;
 for(const r of receipts){
  if(!AUTO_ACCEPTED_PARSERS.includes(r.parser_version))return {status:"blocked",blockers:["automatic_parser_not_accepted"]};
  if(await verifyMatchReceiptBytes(bucket,r,{leagueId,matchId,seasonId:match.season_id})!=="verified")return {status:"blocked",blockers:["automatic_raw_integrity_failed"]};
  const object=await bucket.get(rawReplayKey({leagueId,seasonId:match.season_id,sessionType:"MATCH",sessionId:matchId,receiptId:r.submission_id}));
  if(!object||object.size>MAX_REPLAY_BYTES)return {status:"blocked",blockers:["automatic_raw_integrity_failed"]};
  const bytes=await object.arrayBuffer();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  if(digest!==r.content_sha256||bytes.byteLength!==Number(r.raw_byte_length))return {status:"blocked",blockers:["automatic_raw_integrity_failed"]};
  const raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  const derived=await readDerivedJson(bucket,{key:r.parsed_object_key,sha256:r.parsed_sha256,legacyJson:null});
  const first=derived?.maps?.[0];
  const config=first?.expectedParticipantsSource==="configured"?{expectedParticipants:first.expectedParticipants}:first?.expectedParticipantsSource==="team_configuration"?{teamSize:first.expectedParticipants/2,teamCount:2}:{};
  const parsed=parseMatchEvidence(raw,config);
  if(isObservationOnly(parsed)||parsed.format!==r.parser_version||await hash(parsed)!==r.parsed_sha256)return {status:"blocked",blockers:["automatic_reparse_mismatch"]};
  if(r.submission_id===fresh.primarySubmissionId)selected=parsed;
 }
 if(!selected)return {status:"blocked",blockers:["automatic_source_unconfirmed"]};
 return commitPublication(db,{leagueId,matchId,actorTmidNumber:null,expectedRevision:current.revision,bucket,snapshot,current,fresh,parsed:selected,sourceSubmissionId:fresh.primarySubmissionId,method:"normal",executionMode:"automatic",automaticAttemptId:attemptId});
}
// Bounded cron scan; disabled before any DB work unless a parser has been approved.
export async function processAutomaticMatchPublications(env,db,bucket,leagueId,{now=Math.floor(Date.now()/1000)}={}){
 const result={checked:0,published:0,blocked:0,failed:0};
 if(!db||!bucket||!automaticDeploymentEnabled(env)||!AUTO_ACCEPTED_PARSERS.length)return result;
 const enabled=await db.prepare("SELECT 1 AS enabled FROM league_settings WHERE league_id=? AND setting_key='verification.auto_publish' AND setting_json='true'").bind(leagueId).first();
 if(!enabled)return result;
 const attempts=await claimAutomaticPublicationAttempts(db,leagueId,{now});
 for(const attempt of attempts){
  result.checked++;
  let state="failed",reasons=["automatic_execution_failed"];
  try{
   const r=await attemptAutomaticMatchPublication(env,db,{leagueId,matchId:attempt.matchId,bucket,attemptId:attempt.attemptId});
   state=r.status==="published"?"published":r.status==="blocked"?"blocked":"skipped";
   reasons=r.blockers??(r.reason?[r.reason]:[]);
  }catch{}
  result[state==="published"?"published":state==="failed"?"failed":"blocked"]++;
  try{await finishAutomaticPublicationAttempt(db,attempt,{state,reasons});}catch{ /* lease expiry makes the interruption visible */ }
 }
 return result;
}
