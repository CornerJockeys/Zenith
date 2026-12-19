import {readMatchPickBanMapLock} from "./match-pick-ban-team.js";
import {resolveMatchSalaryVerification} from "./match-salary-verification.js";
import {usesManagedMatchRoster} from "./managed-match-verification.js";
import {resolveMatchVerificationSnapshot} from "./match-verification-config.js";
import {readMatchModerationState} from "./competition-suspensions.js";
import {getMatchPermissionRoster} from "./match-permission-inputs.js";
import {resolveCalculatedMatchPermissions} from "./competition-permissions.js";
import {resolveSeasonCompetitionContext,competitionContextReference} from "./season-competition-policy.js";
import {inspectRecordingRoom,readExpectedMatchRoom,roomIdentity} from "./match-evidence-identity.js";
import {getLatestMatchPermissionInputs} from "./match-permission-inputs.js";
import {compareCrossFormatEvidence} from "./cross-format-comparison.js";
// Authenticated adapters supply receipt provenance. New derived evidence lives in R2.
import {getLatestMatchVerificationSnapshot} from "./match-verification-snapshots.js";
import { rawReplayKey, MAX_REPLAY_BYTES } from "./replay-r2-archive.js";
import { refreshSubmissionTiming } from "./submission-timing.js";
import { parseMatchEvidence } from "./match-export-parser.js";
import { evaluateMatchSubmissions } from "./match-verification-pipeline.js";
import { storeDerivedMatchJson, readDerivedJson } from "./replay-derived-storage.js";

export async function processStructuredReplaySubmission(db,{leagueId,matchId,submissionId,exportData,parserConfig={},bucket}) {
  if(!db)throw new TypeError("database_required");
  if(!leagueId||!matchId||!submissionId)throw new TypeError("submission_identity_required");
  const receipt=await db.prepare(`SELECT s.submission_id,s.status,s.raw_object_key,m.season_id
    FROM match_replay_submissions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id
    WHERE s.league_id=? AND s.match_id=? AND s.submission_id=?`).bind(leagueId,matchId,submissionId).first();
  if(!receipt)throw new Error("submission_receipt_not_found");
  const parsed=parseMatchEvidence(exportData,parserConfig);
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

// Read-only integrity check: a successful HEAD is not proof that the body is unchanged.
export async function readVerifiedMatchReceiptBytes(bucket,row,{leagueId,matchId,seasonId}){
 if(!row.raw_object_key||!row.content_sha256||!Number.isSafeInteger(Number(row.raw_byte_length))||!bucket)return {integrity:"missing",bytes:null};
 const key=rawReplayKey({leagueId,seasonId,sessionType:"MATCH",sessionId:matchId,receiptId:row.submission_id});
 if(row.raw_object_key!==key)return {integrity:"corrupt",bytes:null};
 const object=await bucket.get(key);
 if(!object)return {integrity:"missing",bytes:null};
 if(!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX_REPLAY_BYTES||object.size!==Number(row.raw_byte_length)||object.customMetadata?.receiptId!==row.submission_id||object.customMetadata?.sha256!==row.content_sha256)return {integrity:"corrupt",bytes:null};
 const bytes=await object.arrayBuffer();
 if(bytes.byteLength!==object.size)return {integrity:"corrupt",bytes:null};
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 return hash===row.content_sha256?{integrity:"verified",bytes}:{integrity:"corrupt",bytes:null};
}

export async function verifyMatchReceiptBytes(bucket,row,scope){
 return (await readVerifiedMatchReceiptBytes(bucket,row,scope)).integrity;
}

// Internal, read-only, explicitly selected pair diagnostic. No public route or automatic
// pairwise scans; callers must enforce staff authorization before exposing this report.
export async function compareStoredMatchEvidence(db,{leagueId,matchId,legacySubmissionId,recorderSubmissionId,bucket}){
 if(!db||!bucket||!leagueId||!matchId||!legacySubmissionId||!recorderSubmissionId||
 legacySubmissionId===recorderSubmissionId)throw new TypeError("invalid_comparison_request");
 const match=await db.prepare("SELECT season_id,verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match)throw Error("match_not_found");
 const scope={leagueId,matchId,seasonId:match.season_id};
 const read=async submissionId=>{
  const row=await db.prepare("SELECT submission_id,raw_object_key,raw_byte_length,content_sha256 FROM match_replay_submissions WHERE league_id=? AND match_id=? AND submission_id=?").bind(leagueId,matchId,submissionId).first();
  if(!row)throw Error("submission_receipt_not_found");
  const evidence=await readVerifiedMatchReceiptBytes(bucket,row,scope);
  if(evidence.integrity!=="verified")throw Error("comparison_evidence_"+evidence.integrity);
  let raw;
  try{raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(evidence.bytes));}catch{throw Error("invalid_replay_json");}
  if((raw?.matchId!=null&&raw.matchId!==matchId)||(raw?.sessionId!=null&&raw.sessionId!==matchId))throw Error("comparison_match_identity_mismatch");
  return {raw,sha256:row.content_sha256};
 };
 const legacy=await read(legacySubmissionId),recorder=await read(recorderSubmissionId);
 if(legacy.raw?.source==="zenith-recorder"||!Array.isArray(legacy.raw?.maps)||recorder.raw?.source!=="zenith-recorder")
  throw Error("comparison_format_mismatch");
 const report=compareCrossFormatEvidence(legacy.raw,recorder.raw);
 const current=await db.prepare("SELECT verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!current||Number(current.verification_input_revision)!==Number(match.verification_input_revision))throw Error("verification_inputs_changed");
 return {...report,matchId,inputRevision:Number(match.verification_input_revision),
  sources:{legacy:{submissionId:legacySubmissionId,sha256:legacy.sha256},recorder:{submissionId:recorderSubmissionId,sha256:recorder.sha256}}};
}

export async function evaluateStoredMatchSubmissions(db,{leagueId,matchId,persist=false,bucket,selectedSubmissionId=null,adjudicationSelection=null}){
 if(!db)throw new TypeError("database_required");
 if(persist&&selectedSubmissionId!=null||adjudicationSelection!==null&&(persist||selectedSubmissionId!==null))throw Error("selected_preview_only");
 if(persist)await refreshSubmissionTiming(db,{leagueId,matchId});
 const match=await db.prepare("SELECT match_id,stage,season_id,status,schedule_version,scheduled_start_at,home_team_key,away_team_key,round_key,division,verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match)throw Error("match_not_found");
 const inputRevision=Number(match.verification_input_revision);
 const readGeneration=async()=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(leagueId).first())?.n??0);
 const sourceGeneration=await readGeneration();
 const rows=await db.prepare(`SELECT s.submission_id,s.submitting_franchise_key,s.credited_franchise_key,s.provenance_version,s.submitting_tmid_number,s.submitting_discord_id,s.timing_status,s.status,
 s.content_sha256,s.raw_object_key,s.raw_byte_length,s.receipt_schedule_version,p.parsed_json,p.parsed_object_key,p.parsed_sha256
 FROM match_replay_submissions s LEFT JOIN match_replay_parsed p ON p.submission_id=s.submission_id
 WHERE s.league_id=? AND s.match_id=? ORDER BY s.created_at,s.submission_id LIMIT 51`).bind(leagueId,matchId).all();
 const submissions=[],additionalFindings=[];
 if((rows.results??[]).length>50)additionalFindings.push({code:"verification_receipt_limit_exceeded",severity:"block",limit:50});
 if(match.status==="cancelled")additionalFindings.push({code:"match_cancelled",severity:"block"});
 const outcome=await db.prepare("SELECT 1 AS found FROM match_outcome_events WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 const ncp=await db.prepare("SELECT 1 AS found FROM match_ncp_cases WHERE league_id=? AND match_id=? AND schedule_version=? AND status='pending'").bind(leagueId,matchId,match.schedule_version).first();
 if(outcome)additionalFindings.push({code:"match_outcome_already_recorded",severity:"block"});
 if(ncp)additionalFindings.push({code:"match_ncp_pending",severity:"block"});
 const snapshot=await getLatestMatchVerificationSnapshot(db,leagueId,matchId);
 const permissionInputs=await getLatestMatchPermissionInputs(db,leagueId,matchId);
 const pickBan=await readMatchPickBanMapLock(db,{leagueId,matchId,scheduleVersion:match.schedule_version,seasonId:match.season_id,scheduledStartAt:match.scheduled_start_at,homeTeamKey:match.home_team_key,awayTeamKey:match.away_team_key});
 if(pickBan&& (pickBan.status!=='locked'||!snapshot||JSON.stringify(pickBan)!==JSON.stringify(snapshot.resolution?.pickBan)||JSON.stringify(pickBan.orderedMapUids)!==JSON.stringify(snapshot.maps?.orderedUids)))additionalFindings.push({code:'pick_ban_snapshot_stale',severity:'block',issue:pickBan.issue??null});
 if(snapshot){
  const competition=await resolveSeasonCompetitionContext(db,leagueId,match);
   const salary=await resolveMatchSalaryVerification(db,leagueId,match,competition);
   if(salary||snapshot.resolution?.salaryVerification){
    if(salary?.status!=="within_cap"||JSON.stringify(salary)!==JSON.stringify(snapshot.resolution?.salaryVerification??null))additionalFindings.push({code:"salary_match_snapshot_stale",severity:"block",issues:salary?.issues??[]});
   }
  if(usesManagedMatchRoster(competition)||snapshot.rules?.enforceMatchLineup===true){
   const effective=await resolveMatchVerificationSnapshot(db,leagueId,matchId);
   const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
   // Reuse the exact snapshot producer, not the legacy active-only roster path.
   // No historical attestation or reviewed plan can override a new restriction.
   if(!effective||!usesManagedMatchRoster(competition)||snapshot.rules?.enforceMatchLineup!==true||effective.rules?.enforceMatchLineup!==true||
      effective.resolution.unresolved.length||!effective.resolution.matchLineup||
      !same(effective.resolution.matchLineup,snapshot.resolution?.matchLineup)||
      !same(effective.resolution.moderation,snapshot.resolution?.moderation)||
      !same(effective.resolution.managedPlayoff,snapshot.resolution?.managedPlayoff)||
      !same(effective.resolution.competitionContext,snapshot.resolution?.competitionContext)||
      !same(effective.competitionPolicy,snapshot.competitionPolicy)||!same(effective.players,snapshot.players)||
      !same(effective.rules,snapshot.rules)||!same(effective.maps,snapshot.maps)||!same(effective.match,snapshot.match)){
    additionalFindings.push({code:"managed_lineup_snapshot_stale",severity:"block",issues:effective?.resolution?.unresolved??[]});
   }
  }else{
  // Old snapshots are retained, but cannot bypass a relevant personal restriction.
  const moderation=await readMatchModerationState(db,{leagueId,asOf:match.scheduled_start_at,rosterRows:await getMatchPermissionRoster(db,leagueId,match,competition)});
  if(snapshot.rules?.enforceModeration===true){
   if(!moderation||JSON.stringify(moderation)!==JSON.stringify(snapshot.resolution?.moderation??null)||snapshot.players?.some(p=>moderation.rows.find(r=>r.tmidNumber===p.tmidNumber)?.moderationActive!==p.moderationActive))additionalFindings.push({code:"moderation_snapshot_stale",severity:"block"});
  }else if(moderation?.rows.some(r=>r.moderationActive)){
   additionalFindings.push({code:"moderation_snapshot_stale",severity:"block"});
  }
  if(competition.scoped&&!await db.prepare("SELECT 1 AS published FROM match_publications WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first()){
   const calculated=await resolveCalculatedMatchPermissions(db,leagueId,match,competition);
   if(JSON.stringify(calculated)!==JSON.stringify(snapshot.resolution?.calculatedPermissions??null))additionalFindings.push({code:"calculated_permissions_snapshot_stale",severity:"block"});
  }
  if(JSON.stringify(snapshot.resolution?.competitionContext??null)!==JSON.stringify(competitionContextReference(competition))||competition.scoped&&competition.issues.length)additionalFindings.push({code:"season_competition_snapshot_stale",severity:"block",issues:competition.issues});
 }
 }
 const currentRoom=await readExpectedMatchRoom(db,leagueId,matchId);
 if(snapshot&&Object.hasOwn(snapshot,"expectedRoom")&&roomIdentity(snapshot.expectedRoom)!==roomIdentity(currentRoom))additionalFindings.push({code:"expected_room_snapshot_stale",severity:"block"});
 if(currentRoom?.stale||currentRoom?.status==="failed"&&currentRoom?.authority==="reported_only")additionalFindings.push({code:"expected_room_current_state_unconfirmed",severity:"block"});
 if(snapshot&&(snapshot.resolution?.permissionInputs?.revision??null)!==(permissionInputs?.revision??null))additionalFindings.push({code:"permission_inputs_snapshot_stale",severity:"block"});
 if(snapshot&&(snapshot.match?.seasonId!==match.season_id||snapshot.match?.homeTeamKey!==match.home_team_key||snapshot.match?.awayTeamKey!==match.away_team_key||
 (snapshot.match?.scheduleVersion!=null&&snapshot.match.scheduleVersion!==Number(match.schedule_version))||
 (snapshot.match?.roundKey!=null&&snapshot.match.roundKey!==match.round_key)||
 (snapshot.match?.division!=null&&snapshot.match.division!==match.division)))additionalFindings.push({code:"snapshot_match_identity_changed",severity:"block"});
 for(const row of (rows.results??[]).slice(0,50)){
  let parsed=null,integrity="unverified";
  // A malformed or incomplete receipt remains visible but cannot meet quorum.
  if(row.status==="parsed"){
   const evidence=await readVerifiedMatchReceiptBytes(bucket,row,{leagueId,matchId,seasonId:match.season_id});
   integrity=evidence.integrity;
   if(integrity==="verified"){
    try{
     // Legacy inline JSON is not an integrity-checked derivation.
     const derivedKey=rawReplayKey({leagueId,seasonId:match.season_id,sessionType:"MATCH",sessionId:matchId,receiptId:row.submission_id}).replace(/\/raw\/[^/]+$/,"/parsed/"+encodeURIComponent(row.submission_id)+"/"+row.parsed_sha256+".json");
     if(row.parsed_object_key!==derivedKey||! /^[a-f0-9]{64}$/.test(row.parsed_sha256??""))integrity="corrupt";
     else parsed=await readDerivedJson(bucket,{key:row.parsed_object_key,sha256:row.parsed_sha256,legacyJson:null});
     if(!Array.isArray(parsed?.maps)||!parsed.maps.length){parsed=null;integrity="corrupt";}
     if(parsed&&snapshot){
      const raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(evidence.bytes));
      const authenticated=row.provenance_version===1&&Number.isSafeInteger(Number(row.submitting_tmid_number))&&Number(row.submitting_tmid_number)>0&&!!row.submitting_discord_id;
      const credited=authenticated&&[match.home_team_key,match.away_team_key].includes(row.credited_franchise_key);
      for(const f of inspectRecordingRoom(raw,snapshot))additionalFindings.push({...f,severity:credited||row.submission_id===selectedSubmissionId?f.severity:"review",submissionId:row.submission_id});
     }
    }catch(error){
     // Known integrity failures require review; transient storage failures retry.
     if(!(error instanceof SyntaxError)&&!/missing|mismatch|invalid|corrupt|integrity/i.test(String(error?.message??"")))throw error;
     parsed=null;integrity="corrupt";
    }
   }
  }else if(!row.raw_object_key)integrity="missing";
  if(row.receipt_schedule_version!=null&&Number(row.receipt_schedule_version)!==Number(match.schedule_version)){
   additionalFindings.push({code:"submission_prior_schedule",severity:"review",submissionId:row.submission_id});
   parsed=null; // retain original receipt and archive; no current-schedule quorum
  }
  const actor=Number(row.submitting_tmid_number);
  const authenticated=row.provenance_version===1&&Number.isSafeInteger(actor)&&actor>0&&!!row.submitting_discord_id;
  submissions.push({submissionId:row.submission_id,submittingFranchiseKey:authenticated?row.credited_franchise_key:null,claimedFranchiseKey:row.submitting_franchise_key,
   actorId:authenticated?String(actor):null,provenanceVersion:row.provenance_version,timingStatus:row.timing_status,status:row.status,
   archived:integrity==="verified",integrity,contentSha256:row.content_sha256,parsed});
 }
 if(await readGeneration()!==sourceGeneration)throw Error("verification_inputs_changed");
 const result=await evaluateMatchSubmissions(db,{leagueId,matchId,submissions,persist,inputRevision,additionalFindings,selectedSubmissionId});
 let adjudication=null;
 if(adjudicationSelection!==null){
  const dispositions=adjudicationSelection;
  if(!Array.isArray(dispositions)||dispositions.length!==submissions.length||dispositions.length<3||dispositions.length>50||dispositions.some(d=>!d||typeof d.submissionId!=="string"||typeof d.include!=="boolean"||typeof d.reason!=="string"||!d.reason.trim()||d.reason.trim().length>500)||new Set(dispositions.map(d=>d.submissionId)).size!==submissions.length||submissions.some(s=>!dispositions.some(d=>d.submissionId===s.submissionId)))throw Error("invalid_adjudication_selection");
  const decisions=dispositions.map(d=>({submissionId:d.submissionId,include:d.include,reason:d.reason.trim()})).sort((a,b)=>a.submissionId.localeCompare(b.submissionId));
  const selected=submissions.filter(s=>decisions.some(d=>d.submissionId===s.submissionId&&d.include));
  if(selected.length<2||selected.length===submissions.length||selected.some(s=>s.integrity!=="verified"||!s.archived||s.provenanceVersion!==1||!s.actorId||![match.home_team_key,match.away_team_key].includes(s.submittingFranchiseKey)||!s.parsed?.maps?.length))throw Error("invalid_adjudication_selection");
  const selectedResult=await evaluateMatchSubmissions(db,{leagueId,matchId,submissions:selected,persist:false,inputRevision,additionalFindings});
  adjudication={decisions,selected:selectedResult,excludedCount:submissions.length-selected.length,receiptFacts:submissions.map(s=>({submissionId:s.submissionId,team:s.submittingFranchiseKey,actorId:s.actorId,integrity:s.integrity,rawSha256:s.contentSha256,status:s.status}))};
 }
 const current=await db.prepare("SELECT verification_input_revision FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(Number(current?.verification_input_revision)!==inputRevision||await readGeneration()!==sourceGeneration)throw Error("verification_inputs_changed");
 return {...result,sourceGeneration,...(adjudication?{adjudication}:{})};
}
