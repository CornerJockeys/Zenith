import {processStaffMailboxNotices} from "./staff-mailbox-notices.js";
import {processSeasonArchiveRequests} from './season-archive-operations.js';
import {processWeeklyArchiveCapture} from './season-weekly-archive.js';
import {processWeeklyArchivePublication} from './season-weekly-publication.js';
import {processRegistrationSheetExport} from "./registration-sheet-transport.js";
import { processRegistrationReconciliation } from "./registration-reconciliation.js";
import { processSeasonRegistrationNotices } from "./season-registration-notices.js";
import {processMatchResultNotices} from "./match-result-notices.js";
import {dispatchRecorderData} from "./recorder-data-http.js";
import {pruneRecorderRoomPresence} from "./recorder-room-presence.js";
import {processAutomaticReinstatements} from "./roster-reinstatement.js";
import {queueCompetitionLifecycleNotices} from "./competition-lifecycle-notices.js";
import {processAutomaticSuspensionService} from "./suspension-match-service.js";
import {processMatchBoundSubstituteCompletions} from "./substitute-completion.js";
import {expireSubstituteAffiliations} from "./substitute-transactions.js";
import {runStatisticsRefresh} from "./statistics-refresh.js";
import {refreshHourlyEligibility} from "./competition-projections.js";
import {processAutomaticMatchPublications} from "./match-publication.js";
import {processSubmissionNotices} from "./match-submission-notices.js";
import {queueAvailabilityNotices} from "./scheduling/availability-notices.js";
import {queueOverdueSchedules,deliverScheduleNotices} from "./scheduling/notification-outbox.js";
import {expireScheduleProposals} from "./scheduling/maintenance.js";
import { handleSandboxRecorder } from "./testing/recorder-auth.js";
import { recorderAuthLimit, pruneRecorderAuthLimits } from "./recorder-auth-limits.js";
import { createRecorderPairing, redeemRecorderPairing, handleRecorderDevice } from "./recorder-pairing.js";
import { handleScrimCoordinator } from "./scrim-coordinator-http.js";
import { competitionEnvironment, isolatedTestBindings } from "./competition-environment.js";
import { parsePendingScrimRecordings } from "./scrim-recording-intake.js";
import { recoverPendingMatchReceipts } from "./replay-recovery.js";
import baseWorker from "./index.js";
import { ACTIVE_LEAGUE_ID } from "./league-data.js";
import { handlePlayerRecordRequest } from "./player-records.js";
import {handleOpsServiceDestinationRead} from "./discord-service-destination-routing.js";
import {handleOpsChannelProof} from "./discord-service-destination-proofs.js";
import {handleOpsServiceAction} from "./discord-service-destination-actions.js";
import { handleTicketRecordRequest } from "./ticket-records.js";
import { handleDiscordInteraction } from "./discord-interactions.js";
import { handleActivityApi } from "./activity-http.js";
import { processAutomaticApplicationDecisions } from "./applications.js";
import { processExpiredAssignments } from "./discord-role-sync.js";
import { processDueMatchCheckins } from "./match-day.js";

const TM_ACCOUNT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonError(error, status = 500) {
  return Response.json(
    { status: "error", error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function getBearerToken(request) {
  const authorization = request.headers.get("Authorization") ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function shouldTryPlayerRegistry(request, url) {
  if (request.method !== "GET") return true;

  const match = url.pathname.match(/^\/v1\/players\/account\/([^/]+)$/);
  if (!match) return true;

  let accountId;
  try {
    accountId = decodeURIComponent(match[1]);
  } catch {
    return false;
  }

  return TM_ACCOUNT_ID_PATTERN.test(accountId);
}

async function authorizePlayerRegistration(request, env) {
  const expected = String(env?.ZENITH_BOT_SERVICE_TOKEN ?? "").trim();
  if (!expected) {
    return { ok: false, response: jsonError("player_registration_not_configured", 503) };
  }

  if (!constantTimeEqual(getBearerToken(request), expected)) {
    return { ok: false, response: jsonError("unauthorized", 401) };
  }

  const actorDiscordId = String(
    request.headers.get("X-Discord-Actor-Id") ?? "",
  ).trim();
  if (!/^\d{5,32}$/.test(actorDiscordId)) {
    return { ok: false, response: jsonError("invalid_actor_discord_id", 400) };
  }

  return { ok: true, actorDiscordId };
}

export default {
  async scheduled(_controller, env, ctx) {
    if (competitionEnvironment(env).mode === "testing") return; // Sandbox cron remains disabled until commissioned.
    ctx.waitUntil(
      Promise.all([
        (async()=>{await processAutomaticApplicationDecisions(env,ACTIVE_LEAGUE_ID);return processRegistrationSheetExport(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);})(),
        processExpiredAssignments(
          env,
          env?.OPS_CONTROL_DB,
          ACTIVE_LEAGUE_ID,
        ),
        processDueMatchCheckins(env, env?.OPS_CONTROL_DB, ACTIVE_LEAGUE_ID),
        processSubmissionNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),
        processMatchResultNotices(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),
        processAutomaticMatchPublications(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),
        expireScheduleProposals(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),
        (async()=>{await queueOverdueSchedules(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);await queueAvailabilityNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);return deliverScheduleNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);})(),
        pruneRecorderAuthLimits(env?.OPS_CONTROL_DB),
        processRegistrationReconciliation(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),
        processSeasonRegistrationNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),
        (async()=>{
          await processMatchBoundSubstituteCompletions(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID);
          await expireSubstituteAffiliations(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);
          await processAutomaticSuspensionService(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID);
          await processAutomaticReinstatements(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);
          return queueCompetitionLifecycleNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);
        })(),
        recoverPendingMatchReceipts(env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),
        processSeasonArchiveRequests(env,ACTIVE_LEAGUE_ID,{now:Math.floor(_controller.scheduledTime/1000)}).catch(()=>{console.warn('season_archive_request_processor_unavailable');}),
        processWeeklyArchiveCapture(env,ACTIVE_LEAGUE_ID).catch(()=>{console.warn('weekly_archive_capture_unavailable');}),
        processWeeklyArchivePublication(env,ACTIVE_LEAGUE_ID).catch(()=>{console.warn('weekly_archive_publication_unavailable');}),
        runStatisticsRefresh(env,ACTIVE_LEAGUE_ID,{now:Math.floor(_controller.scheduledTime/1000)}),
        ...(new Date(_controller.scheduledTime).getUTCMinutes() === 0
          ? [parsePendingScrimRecordings(env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),refreshHourlyEligibility(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),pruneRecorderRoomPresence(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID)]
          : []),
      ]),
    );
  },

  async fetch(request, env, ctx) {
    let mode;
    try {
      mode = competitionEnvironment(env).mode;
      if (mode === "testing") isolatedTestBindings(env); // Validate physical isolation before dispatch.
    } catch {
      return jsonError("competition_environment_unavailable", 503);
    }
    const url = new URL(request.url);
    // Sandbox is locked until identity/auth and external integration routing are commissioned.
    // Do not let legacy routes or embedded production Discord configuration escape the boundary.
    if (mode === "testing") return handleSandboxRecorder(request,url,env,ACTIVE_LEAGUE_ID,ctx);

    if (url.pathname.startsWith("/v1/internal/scrim-intake/")) {
      return handleScrimCoordinator(request,url,env,ACTIVE_LEAGUE_ID);
    }

    if (url.pathname === "/v1/recorder/pairings" && request.method === "POST") {
      const limited=await recorderAuthLimit(request,env,ACTIVE_LEAGUE_ID,"create");
      if(limited)return limited;
      return createRecorderPairing(env,ACTIVE_LEAGUE_ID);
    }
    const redeemPairing=url.pathname.match(/^\/v1\/recorder\/pairings\/([0-9a-f]{32})\/redeem$/);
    if(redeemPairing && request.method==="POST"){
      if(!env.OPS_CONTROL_DB)return jsonError("pairing_unavailable",503);
      const limited=await recorderAuthLimit(request,env,ACTIVE_LEAGUE_ID,"redeem");
      if(limited)return limited;
      return redeemRecorderPairing(request,env,ACTIVE_LEAGUE_ID,redeemPairing[1]);
    }
    const recorderDevice=url.pathname.match(/^\/v1\/recorder\/devices\/([0-9a-f]{32})\/(renew|revoke)$/);
    if(recorderDevice){
      if(request.method!=="POST")return jsonError("method_not_allowed",405);
      try{
        const limited=await recorderAuthLimit(request,env,ACTIVE_LEAGUE_ID,recorderDevice[2]);
        if(limited)return limited;
        return await handleRecorderDevice(request,env,ACTIVE_LEAGUE_ID,recorderDevice[1],recorderDevice[2]);
      }catch{
        return jsonError("device_registry_unavailable",503);
      }
    }
    const recorderData=await dispatchRecorderData(request,url,env,ACTIVE_LEAGUE_ID,ctx);
    if(recorderData)return recorderData;
    if(url.pathname.startsWith("/v1/recorder/"))return jsonError("recorder_route_not_found",404);

    if (request.method === "POST" && url.pathname === "/interactions") {
      return handleDiscordInteraction(request, env, ACTIVE_LEAGUE_ID, ctx);
    }

    if (url.pathname.startsWith("/api/activity/")) {
      try {
        return await handleActivityApi(request, url, env, ACTIVE_LEAGUE_ID);
      } catch (error) {
        console.error("Zenith Activity API error", error);
        return jsonError("activity_unavailable", 503);
      }
    }

    const opsAction=await handleOpsServiceAction(request,url,env,ACTIVE_LEAGUE_ID);
    if(opsAction)return opsAction;
    const opsProof=await handleOpsChannelProof(request,url,env,ACTIVE_LEAGUE_ID);
    if(opsProof)return opsProof;
    const opsDestination=await handleOpsServiceDestinationRead(request,url,env,ACTIVE_LEAGUE_ID);
    if(opsDestination)return opsDestination;

    if (url.pathname === "/v1/tickets" || url.pathname.startsWith("/v1/tickets/")) {
      try {
        const ticketResponse = await handleTicketRecordRequest(
          request,
          url,
          env,
          ACTIVE_LEAGUE_ID,
          authorizePlayerRegistration,
        );
        if (ticketResponse) return ticketResponse;
      } catch (error) {
        console.error("TM League ticket registry error", error);
        return jsonError("ticket_registry_unavailable", 503);
      }
    }

    if (shouldTryPlayerRegistry(request, url)) {
      try {
        const playerResponse = await handlePlayerRecordRequest(
          request,
          url,
          env,
          ACTIVE_LEAGUE_ID,
          authorizePlayerRegistration,
        );
        if (playerResponse) return playerResponse;
      } catch (error) {
        console.error("TM League player registry error", error);

        if (request.method !== "GET") {
          return jsonError("player_registry_unavailable", 503);
        }
      }
    }

    return baseWorker.fetch(request, env, ctx);
  },
};
