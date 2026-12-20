import {readMatchOfficialResultStatus} from "./match-official-result-status.js";
import {readNcpWithdrawalState} from "./ncp-withdrawal.js";
import {readMatchSubmissionStatus} from "./match-submission-status.js";
import { getSchedulingAccess, assignmentCoversScope } from "./franchise-access.js";
import { getLeagueSetting } from "./league-config.js";
import { notifyMatchCheckinDue, notifyNcpRequested, notifyNcpDecision } from "./match-discord.js";

const DEFAULT_GRACE_MINUTES = 15;

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function error(code, status = 400) {
  return reply({ status: "error", error: code }, status);
}

async function bodyJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

async function matchRow(db, leagueId, matchId) {
  return db.prepare(
    "SELECT * FROM matches WHERE league_id = ? AND match_id = ?"
  ).bind(leagueId, matchId).first();
}

async function graceSeconds(db, leagueId) {
  const value = await getLeagueSetting(db, leagueId, "match.checkin_grace_minutes");
  const minutes = value == null ? DEFAULT_GRACE_MINUTES : Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 120
    ? minutes * 60 : DEFAULT_GRACE_MINUTES * 60;
}

function mayActForTeam(access, match, teamKey) {
  if (teamKey !== match.home_team_key && teamKey !== match.away_team_key) return false;
  // League administrators cannot impersonate a team's affirmative vote.
  return access.franchiseAssignments.some((assignment) =>
    assignmentCoversScope(assignment, teamKey, match.season_id, match.division)
  );
}

async function actorTeam(db, leagueId, userId, match, teamKey) {
  const access = await getSchedulingAccess(db, leagueId, userId);
  if (!access.actorTmidNumber) return { error: "zenith_identity_required", status: 403 };
  const candidates = [match.home_team_key, match.away_team_key]
    .filter((team) => mayActForTeam(access, match, team));
  const selected = String(teamKey ?? "").trim() || (candidates.length === 1 ? candidates[0] : "");
  if (!selected && candidates.length > 1) return { error: "team_key_required", status: 400 };
  if (!mayActForTeam(access, match, selected)) return { error: "franchise_authority_required", status: 403 };
  return { teamKey: selected, tmidNumber: access.actorTmidNumber };
}

async function appendAudit(db, leagueId, eventType, userId, tmidNumber, details) {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(
    "INSERT INTO ops_audit_events (event_id,league_id,event_type,event_at,actor_discord_user_id,actor_tmid_number,source,request_json,created_at) VALUES (?,?,?,?,?,?,'match-intake',?,?)"
  ).bind(crypto.randomUUID(), leagueId, eventType, now, userId, tmidNumber,
    JSON.stringify(details), now).run();
}

async function caseRow(db, leagueId, matchId) {
  return db.prepare(
    "SELECT * FROM match_ncp_cases WHERE league_id = ? AND match_id = ? ORDER BY created_at DESC, case_id DESC LIMIT 1"
  ).bind(leagueId, matchId).first();
}

async function caseVotes(db, caseId) {
  if (!caseId) return [];
  const result = await db.prepare(
    "SELECT team_key, actor_tmid_number, response, responded_at FROM match_ncp_votes WHERE case_id = ? ORDER BY team_key"
  ).bind(caseId).all();
  return (result.results ?? []).map((row) => ({
    teamKey: row.team_key,
    actorTmidNumber: Number(row.actor_tmid_number),
    response: row.response,
    respondedAt: Number(row.responded_at),
  }));
}

async function playConfirmations(db, leagueId, match) {
  const result = await db.prepare(
    "SELECT team_key, actor_tmid_number, response, responded_at FROM match_play_confirmations WHERE league_id = ? AND match_id = ? AND schedule_version = ? ORDER BY team_key"
  ).bind(leagueId, match.match_id, match.schedule_version).all();
  return (result.results ?? []).map((row) => ({
    teamKey: row.team_key,
    actorTmidNumber: Number(row.actor_tmid_number),
    response: row.response,
    respondedAt: Number(row.responded_at),
  }));
}

async function matchOutcome(db, leagueId, matchId) {
  return db.prepare(
    "SELECT outcome_type, source_id, penalized_team_key, created_at FROM match_outcome_events WHERE league_id = ? AND match_id = ?"
  ).bind(leagueId, matchId).first();
}

export async function readMatchDayState(db, leagueId, matchId, bucket=null) {
  const match = await matchRow(db, leagueId, matchId);
  if (!match) return error("match_not_found", 404);
  const [confirmations, ncp, outcome, grace] = await Promise.all([
    playConfirmations(db, leagueId, match),
    caseRow(db, leagueId, matchId),
    matchOutcome(db, leagueId, matchId),
    graceSeconds(db, leagueId),
  ]);
  const votes = await caseVotes(db, ncp?.case_id);
  const submissionStatus=await readMatchSubmissionStatus(db,leagueId,match,confirmations);
  const hasBothPlayed=submissionStatus.bothPlayed;
  const hasDispute = confirmations.some((row) => row.response === "not_played");
  const now = Math.floor(Date.now() / 1000);
  const deadline = match.scheduled_start_at == null ? null : Number(match.scheduled_start_at) + grace;
  const isCurrentCase = ncp && Number(ncp.schedule_version) === Number(match.schedule_version);
  const officialResult=await readMatchOfficialResultStatus(db,bucket,{leagueId,matchId});
  const ncpWithdrawal=outcome?await readNcpWithdrawalState(db,{leagueId,matchId}):null;
  const held=outcome?await db.prepare("SELECT 1 AS held FROM current_competition_correction_holds WHERE league_id=? AND target_kind='match' AND target_id=?").bind(leagueId,matchId).first():null;
  const state = ncpWithdrawal?.status==="withdrawn_unresolved"?"ncp_withdrawn_unresolved":outcome&&held?"ncp_under_review":outcome ? "ncp_processed" :
    officialResult?.sourceKind==="publication"?officialResult.status==="under_review"?"result_under_review":officialResult.status==="resolved"?"result_published":"result_unconfirmed":
    isCurrentCase && ncp.status === "pending" ? "ncp_pending" :
    hasDispute ? "match_disputed" :
    hasBothPlayed ? "awaiting_submissions" :
    deadline == null || now < deadline ? "awaiting_start" : "awaiting_confirmation";
  return reply({
    matchId,
    homeTeamKey: String(match.home_team_key),
    awayTeamKey: String(match.away_team_key),
    scheduleVersion: Number(match.schedule_version),
    deadlineAt: deadline,
    graceMinutes: grace / 60,
    state,
    confirmations,
    submissionStatus,
    ncp: !ncp ? null : {
      caseId: ncp.case_id,
      penalizedTeamKey: ncp.penalized_team_key,
      initiatingTeamKey: ncp.initiating_team_key,
      status: ncp.status,
      reason: ncp.reason,
      scheduleVersion: Number(ncp.schedule_version),
      votes,
    },
    ncpWithdrawal,
    officialResult,
    outcome: !outcome ? null : {
      type: outcome.outcome_type,
      withdrawn:ncpWithdrawal?.status==="withdrawn_unresolved",
      penalizedTeamKey: outcome.penalized_team_key,
      sourceId: outcome.source_id,
    },
  });
}

function scheduledMatchAllowed(match) {
  return match.status === "scheduled" && match.scheduled_start_at != null;
}

export async function recordMatchConfirmation(request, db, leagueId, userId, matchId) {
  const match = await matchRow(db, leagueId, matchId);
  if (!match) return error("match_not_found", 404);
  if (!scheduledMatchAllowed(match)) return error("match_not_scheduled", 409);
  const body = await bodyJson(request);
  if (!body || !["played","not_played"].includes(body.response)) return error("invalid_match_confirmation");
  const actor = await actorTeam(db, leagueId, userId, match, body.teamKey);
  if (actor.error) return error(actor.error, actor.status);
  if (await matchOutcome(db, leagueId, matchId)) return error("match_already_resolved", 409);

  const now = Math.floor(Date.now() / 1000);
  await db.prepare(
    "INSERT INTO match_play_confirmations (league_id,match_id,schedule_version,team_key,actor_tmid_number,response,responded_at) VALUES (?,?,?,?,?,?,?) " +
    "ON CONFLICT(league_id,match_id,schedule_version,team_key) DO UPDATE SET actor_tmid_number=excluded.actor_tmid_number,response=excluded.response,responded_at=excluded.responded_at"
  ).bind(leagueId, matchId, match.schedule_version, actor.teamKey, actor.tmidNumber,
    body.response, now).run();
  await appendAudit(db, leagueId, "match.play_confirmation", userId, actor.tmidNumber,
    { matchId, scheduleVersion: match.schedule_version, teamKey: actor.teamKey, response: body.response });
  return readMatchDayState(db, leagueId, matchId);
}

export async function initiateNcp(request, db, leagueId, userId, matchId, env = null) {
  const match = await matchRow(db, leagueId, matchId);
  if (!match) return error("match_not_found", 404);
  if (!scheduledMatchAllowed(match)) return error("match_not_scheduled", 409);
  const body = await bodyJson(request);
  if (!body) return error("invalid_json");
  const actor = await actorTeam(db, leagueId, userId, match, body.teamKey);
  if (actor.error) return error(actor.error, actor.status);
  const penalized = String(body.penalizedTeamKey ?? "").trim();
  if (penalized !== match.home_team_key && penalized !== match.away_team_key) {
    return error("invalid_penalized_team");
  }
  const reason = String(body.reason ?? "").trim();
  if (!reason || reason.length > 500) return error("ncp_reason_required");
  const now = Math.floor(Date.now() / 1000);
  const grace = await graceSeconds(db, leagueId);
  if (now < Number(match.scheduled_start_at) + grace) return error("ncp_grace_period_active", 409);
  if (await matchOutcome(db, leagueId, matchId)) return error("match_already_resolved", 409);
  const confirmations = await playConfirmations(db, leagueId, match);
  if ([match.home_team_key, match.away_team_key].every((team) =>
    confirmations.some((row) => row.teamKey === team && row.response === "played"))) {
    return error("match_already_confirmed_played", 409);
  }

  const caseId = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare(
        "INSERT INTO match_ncp_cases (case_id,league_id,match_id,schedule_version,penalized_team_key,initiating_team_key,initiated_by_tmid_number,reason,status,created_at) VALUES (?,?,?,?,?,?,?,?,'pending',?)"
      ).bind(caseId, leagueId, matchId, match.schedule_version, penalized,
        actor.teamKey, actor.tmidNumber, reason, now),
      db.prepare(
        "INSERT INTO match_ncp_votes (case_id,league_id,team_key,actor_tmid_number,response,responded_at) VALUES (?,?,?,?, 'accepted',?)"
      ).bind(caseId, leagueId, actor.teamKey, actor.tmidNumber, now),
    ]);
  } catch {
    return error("ncp_case_conflict", 409);
  }
  await appendAudit(db, leagueId, "match.ncp.initiated", userId, actor.tmidNumber,
    { matchId, caseId, penalizedTeamKey: penalized, teamKey: actor.teamKey, reason });
  if (env) await notifyNcpRequested(env, db, leagueId, { matchId, caseId, penalizedTeamKey: penalized });
  return readMatchDayState(db, leagueId, matchId);
}

export async function respondToNcp(request, db, leagueId, userId, matchId, env = null) {
  const match = await matchRow(db, leagueId, matchId);
  if (!match) return error("match_not_found", 404);
  const body = await bodyJson(request);
  if (!body || !["accepted","rejected"].includes(body.response)) return error("invalid_ncp_response");
  const actor = await actorTeam(db, leagueId, userId, match, body.teamKey);
  if (actor.error) return error(actor.error, actor.status);
  const caseId = String(body.caseId ?? "").trim();
  const pending = await db.prepare(
    "SELECT * FROM match_ncp_cases WHERE league_id=? AND match_id=? AND case_id=?"
  ).bind(leagueId, matchId, caseId).first();
  if (!pending) return error("ncp_case_not_found", 404);
  if (pending.status !== "pending" || Number(pending.schedule_version) !== Number(match.schedule_version)) {
    return error("ncp_case_not_open", 409);
  }
  if (await matchOutcome(db, leagueId, matchId)) return error("match_already_resolved", 409);

  const now = Math.floor(Date.now() / 1000);
  const changes = await db.batch([
    db.prepare(
      "INSERT INTO match_ncp_votes (case_id,league_id,team_key,actor_tmid_number,response,responded_at) " +
      "SELECT ?,?,?,?, ?,? WHERE EXISTS (SELECT 1 FROM match_ncp_cases WHERE case_id=? AND status='pending' AND schedule_version=?) " +
      "ON CONFLICT(case_id,team_key) DO UPDATE SET actor_tmid_number=excluded.actor_tmid_number,response=excluded.response,responded_at=excluded.responded_at " +
      "WHERE EXISTS (SELECT 1 FROM match_ncp_cases WHERE case_id=? AND status='pending' AND schedule_version=?)"
    ).bind(caseId, leagueId, actor.teamKey, actor.tmidNumber, body.response, now,
      caseId, match.schedule_version, caseId, match.schedule_version),
    db.prepare(
      "UPDATE match_ncp_cases SET status='rejected', resolved_at=? WHERE case_id=? AND status='pending' " +
      "AND EXISTS (SELECT 1 FROM match_ncp_votes WHERE case_id=? AND response='rejected')"
    ).bind(now, caseId, caseId),
    db.prepare(
      "UPDATE match_ncp_cases SET status='processed', resolved_at=? WHERE case_id=? AND status='pending' " +
      "AND (SELECT COUNT(*) FROM match_ncp_votes WHERE case_id=? AND response='accepted' AND team_key IN (?,?))=2 " +
      "AND EXISTS (SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND status='scheduled' AND schedule_version=?)"
    ).bind(now, caseId, caseId, match.home_team_key, match.away_team_key,
      leagueId, matchId, match.schedule_version),
    db.prepare(
      "INSERT OR IGNORE INTO match_outcome_events (league_id,match_id,outcome_type,source_id,penalized_team_key,created_at) " +
      "SELECT league_id,match_id,'ncp',case_id,penalized_team_key,? FROM match_ncp_cases WHERE case_id=? AND status='processed'"
    ).bind(now, caseId),
  ]);
  await appendAudit(db, leagueId, "match.ncp.responded", userId, actor.tmidNumber,
    { matchId, caseId, teamKey: actor.teamKey, response: body.response });
  const outcome = changes?.[2]?.meta?.changes ? "processed" :
    changes?.[1]?.meta?.changes ? "rejected" : "";
  if (outcome && env) await notifyNcpDecision(env, db, leagueId, { matchId, caseId, status: outcome });
  return readMatchDayState(db, leagueId, matchId);
}

// Persist prompt before sending. Retry failed or interrupted attempts only while relevant.
export async function processDueMatchCheckins(env, db, leagueId, now = Math.floor(Date.now() / 1000), send = null) {
 if(!db||env?.ZENITH_COMPETITION_ENVIRONMENT==="testing")return {prompted:0,sent:0,retried:0,skipped:0};
 const grace=await graceSeconds(db,leagueId);
 const eligible="m.status='scheduled' AND m.scheduled_start_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id) AND NOT EXISTS(SELECT 1 FROM match_ncp_cases c WHERE c.league_id=m.league_id AND c.match_id=m.match_id AND c.status='pending' AND c.schedule_version=m.schedule_version) AND (SELECT COUNT(*) FROM match_play_confirmations x WHERE x.league_id=m.league_id AND x.match_id=m.match_id AND x.schedule_version=m.schedule_version AND x.team_key IN(m.home_team_key,m.away_team_key))<2";
 const {results}=await db.prepare("SELECT m.match_id,m.schedule_version,m.scheduled_start_at FROM matches m WHERE m.league_id=? AND "+eligible+" AND m.scheduled_start_at+?<=? AND m.scheduled_start_at>=? AND NOT EXISTS(SELECT 1 FROM match_checkin_prompts p WHERE p.league_id=m.league_id AND p.match_id=m.match_id AND p.schedule_version=m.schedule_version) ORDER BY m.scheduled_start_at,m.match_id LIMIT 40").bind(leagueId,grace,now,now-86400).all();
 let prompted=0,sent=0,retried=0,skipped=0;
 for(const m of results??[]){
 const saved=await db.prepare("INSERT OR IGNORE INTO match_checkin_prompts(league_id,match_id,schedule_version,due_at,prompted_at,next_attempt_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM matches m WHERE m.league_id=? AND m.match_id=? AND m.schedule_version=? AND "+eligible+")").bind(leagueId,m.match_id,m.schedule_version,Number(m.scheduled_start_at)+grace,now,now,leagueId,m.match_id,m.schedule_version).run();
 prompted+=Number(saved.meta?.changes??0);
 }
 await db.prepare("UPDATE match_checkin_prompts SET delivery_status='failed',lease_token=NULL,lease_until=NULL WHERE league_id=? AND delivery_status='pending' AND attempts>=8 AND (lease_until IS NULL OR lease_until<=?)").bind(leagueId,now).run();
 const due=await db.prepare("SELECT p.* FROM match_checkin_prompts p WHERE p.league_id=? AND p.delivery_status IN('pending','failed') AND p.attempts<8 AND p.next_attempt_at<=? AND (p.lease_until IS NULL OR p.lease_until<=?) ORDER BY p.next_attempt_at,p.match_id LIMIT 20").bind(leagueId,now,now).all();
 for(const p of due.results??[]){
  const token=crypto.randomUUID();
  const claim=await db.prepare("UPDATE match_checkin_prompts SET attempts=attempts+1,lease_token=?,lease_until=? WHERE league_id=? AND match_id=? AND schedule_version=? AND delivery_status IN('pending','failed') AND attempts<8 AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)").bind(token,now+120,leagueId,p.match_id,p.schedule_version,now,now).run();
  if(!claim.meta?.changes)continue;
  let delivery="failed";
  try{
   const m=await db.prepare("SELECT m.* FROM matches m WHERE m.league_id=? AND m.match_id=? AND m.schedule_version=? AND m.scheduled_start_at>=? AND "+eligible).bind(leagueId,p.match_id,p.schedule_version,now-86400).first();
   if(!m)delivery="skipped";
   else{
    const confirmations=await db.prepare("SELECT team_key FROM match_play_confirmations WHERE league_id=? AND match_id=? AND schedule_version=?").bind(leagueId,p.match_id,p.schedule_version).all();
    const outstanding=[m.home_team_key,m.away_team_key].filter(t=>!(confirmations.results??[]).some(c=>c.team_key===t));
    if(!outstanding.length)delivery="skipped";
    else{
     const payload={matchId:p.match_id,dueAt:Number(p.due_at),graceMinutes:(Number(p.due_at)-Number(m.scheduled_start_at))/60,outstandingTeamKeys:outstanding};
     const notice=send?await send(payload):await notifyMatchCheckinDue({...env,SCHEDULE_OUTBOX_DELIVERY:true,OPERATIONAL_DELIVERY_KEY:JSON.stringify([p.match_id,p.schedule_version])},db,leagueId,payload);
     delivery=notice?.posted?"sent":notice?.skipped?"skipped":"failed";
    }
   }
  }catch{}
  const result=await db.prepare("UPDATE match_checkin_prompts SET delivery_status=?,next_attempt_at=?,lease_token=NULL,lease_until=NULL WHERE league_id=? AND match_id=? AND schedule_version=? AND lease_token=?").bind(delivery,now+Math.min(3600,30*2**Math.min(Number(p.attempts),7)),leagueId,p.match_id,p.schedule_version,token).run();
  if(result.meta?.changes){if(delivery==="sent")sent++;else if(delivery==="skipped")skipped++;else retried++;}
 }
 return {prompted,sent,retried,skipped};
}
