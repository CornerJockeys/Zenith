import {authorizeCapabilityRequest} from "./capability-sessions.js";
import {readMatchSubmissionStatus} from "./match-submission-status.js";
import {readMatchOfficialResultStatus} from "./match-official-result-status.js";
import {rawReplayKey,MAX_REPLAY_BYTES} from "./replay-r2-archive.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const fail=x=>{throw Error(x)};
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const identity=(db,a)=>db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(a.leagueId,a.tmidNumber,a.discordUserId).first();
const matchReceipt=(db,a)=>db.prepare(`SELECT r.submission_id AS receipt_id,r.status AS receipt_status,r.source,r.created_at AS received_at,r.raw_archived_at AS archived_at,
 r.raw_object_key,r.raw_byte_length,r.content_sha256 AS raw_sha256,r.credited_franchise_key,r.submitting_franchise_key,r.timing_status,r.receipt_schedule_version,
 m.match_id,m.season_id,m.status,m.schedule_version,m.verification_input_revision,m.home_team_key,m.away_team_key,
 v.status AS case_status,v.revision AS case_revision,v.input_revision AS case_input_revision,v.staff_inbox_item_id,
 EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=m.league_id AND h.target_kind='match' AND h.target_id=m.match_id) AS held
 FROM match_replay_submissions r JOIN matches m ON m.league_id=r.league_id AND m.match_id=r.match_id
 LEFT JOIN match_verification_cases v ON v.league_id=m.league_id AND v.match_id=m.match_id
 WHERE r.league_id=? AND r.match_id=? AND r.submission_id=? AND r.submitting_tmid_number=? AND r.submitting_discord_id=? AND r.provenance_version=1`).bind(a.leagueId,a.sessionId,a.receiptId,a.tmidNumber,a.discordUserId).first();
const scrimReceipt=(db,a)=>db.prepare(`SELECT r.receipt_id,r.status AS receipt_status,r.received_at,r.archived_at,r.raw_object_key,r.raw_byte_length,r.raw_sha256,r.submission_source AS source,
 s.season_id,s.status,s.evidence_revision,s.policy,p.plan_sha256,
 COALESCE(z.revision,CASE WHEN d.scrim_id IS NOT NULL OR c.scrim_id IS NOT NULL THEN 0 END) AS review_revision,
 COALESCE(z.evidence_revision,d.evidence_revision,c.evidence_revision) AS review_evidence_revision,
 EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id) AS held,
 EXISTS(SELECT 1 FROM scrim_accepted_results t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id) AS accepted_record_exists
 FROM scrim_recording_receipts r JOIN scrim_intake_sessions s ON s.league_id=r.league_id AND s.scrim_id=r.scrim_id
 LEFT JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 LEFT JOIN current_scrim_review_successors z ON z.league_id=s.league_id AND z.scrim_id=s.scrim_id
 LEFT JOIN scrim_development_reviews d ON d.league_id=s.league_id AND d.scrim_id=s.scrim_id
 LEFT JOIN scrim_scoring_reviews c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id
 WHERE r.league_id=? AND r.scrim_id=? AND r.receipt_id=? AND r.tmid_number=? AND (r.submitting_discord_id IS NULL OR r.submitting_discord_id=?)`).bind(a.leagueId,a.sessionId,a.receiptId,a.tmidNumber,a.discordUserId).first();
function receipt(a,r){
 const recorded=r.archived_at!=null&&r.raw_object_key===rawReplayKey({leagueId:a.leagueId,seasonId:r.season_id,sessionType:a.sessionType==="matches"?"MATCH":"SCRIM",sessionId:a.sessionId,receiptId:a.receiptId})&&/^[a-f0-9]{64}$/.test(r.raw_sha256??"")&&Number.isSafeInteger(r.raw_byte_length)&&r.raw_byte_length>0&&r.raw_byte_length<=MAX_REPLAY_BYTES;
 return {receiptId:r.receipt_id,source:r.source??"recorder",receivedAt:r.received_at,archiveState:recorded?"archive_recorded":r.archived_at!=null?"archive_unconfirmed":"awaiting_archive",archivedAt:recorded?r.archived_at:null,sha256:recorded?r.raw_sha256:null,byteLength:recorded?r.raw_byte_length:null,bodyReverified:false,processingState:r.receipt_status,creditedFranchiseKey:r.credited_franchise_key??null,claimedFranchiseKey:r.submitting_franchise_key??null,timingStatus:r.timing_status??null,receiptScheduleVersion:r.receipt_schedule_version??null};
}
async function matchProgress(db,bucket,a,r,now){
 const confirmations=(await db.prepare("SELECT team_key AS teamKey,actor_tmid_number AS actorTmidNumber,response FROM match_play_confirmations WHERE league_id=? AND match_id=? AND schedule_version=? ORDER BY team_key").bind(a.leagueId,a.sessionId,r.schedule_version).all()).results??[];
 const submissions=await readMatchSubmissionStatus(db,a.leagueId,r,confirmations,now);
 const canonical=await readMatchOfficialResultStatus(db,bucket,{leagueId:a.leagueId,matchId:a.sessionId});
 const current=r.case_revision!=null&&r.case_input_revision===r.verification_input_revision;
 const missing=submissions.teams.filter(t=>t.state==="missing").map(t=>t.teamKey);
 const verificationState=r.held?"under_review":r.case_revision!=null&&!current?"stale":!current?"not_evaluated":r.case_status==="pass"?"passed":r.case_status==="blocked"&&!r.staff_inbox_item_id&&missing.length?"awaiting_opposing_evidence":r.case_status==="review"?"review_required":"blocked";
 // Never infer publication or independent quorum from the receipt/team counts.
 return {scopeToken:String(r.schedule_version),scheduleVersion:r.schedule_version,receiptScope:r.receipt_schedule_version==null?"unknown":r.receipt_schedule_version===r.schedule_version?"current":"prior_revision",
  inputRevision:r.verification_input_revision,verificationState,verificationRevision:current?r.case_revision:null,
  submissionProgress:{bothPlayed:submissions.bothPlayed,submissionDeadlineAt:submissions.submissionDeadlineAt,deadlineState:submissions.deadlineState,teams:submissions.teams,priorOrUnscopedReceipts:submissions.priorOrUnscopedReceipts,missingCreditedTeams:missing},
  officialResult:canonical?{status:canonical.status,sourceKind:canonical.sourceKind,resultRevision:canonical.resultRevision,adjudicated:canonical.adjudicated,matchOutcome:canonical.status==="resolved"?canonical.matchOutcome:null,maps:canonical.status==="resolved"?canonical.maps:[]}:null};
}
function scrimProgress(r){
 return {scopeToken:r.plan_sha256??null,evidenceRevision:r.evidence_revision,policy:r.policy,
  reviewRevision:r.review_revision??null,reviewState:r.held?"under_review":r.review_revision==null?"not_reviewed":r.status!=="closed"||r.review_evidence_revision!==r.evidence_revision?"stale_evidence":"review_recorded",
  officialResult:r.accepted_record_exists?{status:"unconfirmed",sourceKind:"legacy_accepted_record"}:null,competitiveCreditConfirmed:false};
}
// Exact receipt owner only. Do not use a staff role, team affiliation, UUID
// knowledge, or other player's receipt as an alternative ownership proof.
export async function readOwnedReceiptStatus(db,bucket,a,{now=Math.floor(Date.now()/1000)}={}){
 if(!key(a.leagueId)||!key(a.sessionId)||!key(a.receiptId)||!["matches","scrims"].includes(a.sessionType)||!["testing","production"].includes(a.environment)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!Number.isSafeInteger(a.tmidNumber)||a.tmidNumber<1||!Number.isSafeInteger(now)||now<1)fail("invalid_receipt_status_scope");
 if(!await identity(db,a))fail("registered_player_required");
 const g=await generation(db,a.leagueId),read=()=>a.sessionType==="matches"?matchReceipt(db,a):scrimReceipt(db,a),r=await read();
 if(!r||a.environment==="testing"&&r.season_id!=="sandbox-weekend")fail("receipt_not_found");
 const progress=a.sessionType==="matches"?await matchProgress(db,bucket,a,r,now):scrimProgress(r);
 if(JSON.stringify(r)!==JSON.stringify(await read())||g!==await generation(db,a.leagueId)||!await identity(db,a))fail("receipt_status_context_changed");
 return {schema:"zenith.owned-receipt-status.v1",asOf:now,sessionType:a.sessionType,sessionId:a.sessionId,seasonId:r.season_id,sessionStatus:r.status,receipt:receipt(a,r),progress};
}
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function handleRecorderReceiptStatus(request,url,env,leagueId){
 const route=url.pathname.match(/^\/v1\/recorder\/(matches|scrims)\/([A-Za-z0-9._:-]{1,120})\/receipts\/([A-Za-z0-9._:-]{1,120})$/);
 if(!route)return reply({error:"recorder_route_not_found"},404);
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 if(!env?.OPS_CONTROL_DB)return reply({error:"receipt_status_unavailable"},503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return reply({error:"recorder_device_required"},403);
 if(url.search)return reply({error:"invalid_receipt_status_query"},400);
 try{
  const result=await readOwnedReceiptStatus(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,sessionType:route[1],sessionId:route[2],receiptId:route[3],tmidNumber:auth.session.actor.tmidNumber,discordUserId:auth.session.actor.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"});
  const fresh=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");if(!fresh.ok)return fresh.response;
  return reply(result);
 }catch(e){
  const code=e?.message;
  if(code==="registered_player_required")return reply({error:code},403);
  if(code==="receipt_not_found")return reply({error:code},404);
  if(code==="receipt_status_context_changed")return reply({error:code},409);
  return reply({error:"receipt_status_unavailable"},503);
 }
}
