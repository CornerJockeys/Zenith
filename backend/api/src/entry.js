import {handleRecorderReceiptStatus} from "./owned-receipt-status.js";
import {handleRecorderAttribution} from "./submission-attribution.js";
import {handleRecorderDiscovery} from "./session-discovery.js";
import {processAutomaticReinstatements} from "./roster-reinstatement.js";
import {queueCompetitionLifecycleNotices} from "./competition-lifecycle-notices.js";
import {processAutomaticSuspensionService} from "./suspension-match-service.js";
import {processMatchBoundSubstituteCompletions} from "./substitute-completion.js";
import {expireSubstituteAffiliations} from "./substitute-transactions.js";
import {refreshHourlyEligibility} from "./competition-projections.js";
import {processAutomaticMatchPublications} from "./match-publication.js";
import {processSubmissionNotices} from "./match-submission-notices.js";
import {handleRecorderContext} from "./recorder-context-http.js";
import {queueOverdueSchedules,deliverScheduleNotices} from "./scheduling/notification-outbox.js";
import {expireScheduleProposals} from "./scheduling/maintenance.js";
import { handleSandboxRecorder } from "./testing/recorder-auth.js";
import { recorderAuthLimit, pruneRecorderAuthLimits } from "./recorder-auth-limits.js";
import { createRecorderPairing, redeemRecorderPairing, handleRecorderDevice } from "./recorder-pairing.js";
import { handleScrimCoordinator } from "./scrim-coordinator-http.js";
import { handleRecorderIntake } from "./recorder-intake-http.js";
import { competitionEnvironment, isolatedTestBindings } from "./competition-environment.js";
import { parsePendingScrimRecordings } from "./scrim-recording-intake.js";
import { recoverPendingMatchReceipts } from "./replay-recovery.js";
import baseWorker from "./index.js";
import { ACTIVE_LEAGUE_ID } from "./league-data.js";
import { handlePlayerRecordRequest } from "./player-records.js";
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
        processAutomaticApplicationDecisions(
          env,
          ACTIVE_LEAGUE_ID,
        ),
        processExpiredAssignments(
          env,
          env?.OPS_CONTROL_DB,
          ACTIVE_LEAGUE_ID,
        ),
        processDueMatchCheckins(env, env?.OPS_CONTROL_DB, ACTIVE_LEAGUE_ID),
        processSubmissionNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),
        processAutomaticMatchPublications(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),
        expireScheduleProposals(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID),
        (async()=>{await queueOverdueSchedules(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);return deliverScheduleNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);})(),
        pruneRecorderAuthLimits(env?.OPS_CONTROL_DB),
        (async()=>{
          await processMatchBoundSubstituteCompletions(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID);
          await expireSubstituteAffiliations(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);
          await processAutomaticSuspensionService(env,env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID);
          await processAutomaticReinstatements(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);
          return queueCompetitionLifecycleNotices(env,env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID);
        })(),
        recoverPendingMatchReceipts(env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),
        ...(new Date(_controller.scheduledTime).getUTCMinutes() === 0
          ? [parsePendingScrimRecordings(env?.OPS_CONTROL_DB,env?.RECORDINGS_BUCKET,ACTIVE_LEAGUE_ID),refreshHourlyEligibility(env?.OPS_CONTROL_DB,ACTIVE_LEAGUE_ID)]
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
    if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/context$/.test(url.pathname))return handleRecorderContext(request,url,env,ACTIVE_LEAGUE_ID);
    if(/^\/v1\/recorder\/matches\/[A-Za-z0-9._:-]{1,120}\/attribution$/.test(url.pathname))return handleRecorderAttribution(request,url,env,ACTIVE_LEAGUE_ID);
    if(/^\/v1\/recorder\/(matches|scrims)\/[A-Za-z0-9._:-]{1,120}\/receipts\/[A-Za-z0-9._:-]{1,120}$/.test(url.pathname))return handleRecorderReceiptStatus(request,url,env,ACTIVE_LEAGUE_ID);
    if (url.pathname === "/v1/recorder/sessions") return handleRecorderDiscovery(request,url,env,ACTIVE_LEAGUE_ID);
    if (url.pathname.startsWith("/v1/recorder/")) {
      return handleRecorderIntake(request,url,env,ACTIVE_LEAGUE_ID,ctx);
    }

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
