import {readTransactionWindow,recordTransactionWindow,readPlayerTransactions,recordPlayerTransaction} from "./season-transactions.js";
import {getPlayerIdentityByDiscord} from "./player-identity.js";
import {handlePracticeAvailability} from "./scheduling/practice-availability.js";
import {handlePersonalStatisticsExport} from './personal-statistics-export.js';
import {handlePlayerSeasonProfile} from './player-season-profile.js';
import {handleRosterActivityRequest} from './activity-roster-activity.js';
import {readSeasonSettlementReadiness} from './season-settlement.js';
import {previewFfaObservationReview,recordFfaObservationReview,readFfaObservationReview} from './scrim-ffa-observation-review.js';
import {readSeasonFfaRating} from './season-ffa-rating.js';
import {readSeasonRatingOpeningPolicy,recordSeasonRatingOpeningPolicy,readSeasonRatingSeed,previewSeasonRatingSeed,recordSeasonRatingSeed} from './season-rating-opening.js';
import {previewPlayerInitialPlacement} from './season-placement.js';
import {transferDepartmentTicket} from "./ticket-department-transfer.js";
import {handleFixtureAvailability} from "./scheduling/team-availability.js";
import {handleAvailability} from "./scheduling/availability-http.js";
import {readPanelJson} from "./testing/panel-http.js";
import {handleScrimRoomPoolAdmin} from "./scrim-room-pool.js";
import {BETA_SCRIM_SETTING,sandboxScrimAdmin,sandboxFfaConfigAdmin} from "./testing/scrim-admin.js";
import {handleRecorderWhitelistAdmin,readRecorderRoomAvailability} from "./recorder-room-presence.js";
import { reconcileCommunityMembershipPage, reconcileKnownCommunityMembersPage } from "./community-membership.js";
import {handleDiscordDestinationDrafts} from "./discord-destination-drafts.js";
import {handleActivityScrimRead} from "./activity-scrim-read.js";
import {materializeScrimStatistics} from "./scrim-statistics-refresh.js";
import {canScoutDivision,readStatisticsScouting} from "./statistics-scouting.js";
import {readStatisticsEligibility} from "./statistics-eligibility.js";
import {readScrimStatistics} from "./scrim-statistics.js";
import {readStatisticsCatalog,readLeagueStatistics,readStatisticsPlayer,searchStatisticsPlayers} from "./league-statistics.js";
import {authorizeRoomInterruption,readRoomInterruptionAuthorizationContext} from "./room-interruption-authorization.js";
import {readPlayerRoomAccess} from "./player-room-access.js";
import {authorizeMatchPickBanTeamSession,readMatchPickBanForTeam,actMatchPickBanForTeam,lockMatchPickBanMaps,readMatchPickBanTeamAdmin} from "./match-pick-ban-team.js";
import {readMatchPickBanDraft,writeMatchPickBanDraft} from "./match-pick-ban-drafts.js";
import {readRoomAccessDraft,recordRoomAccessDraft,previewFrozenScrimRoomAccess} from "./room-access-policy-drafts.js";
import {readRoomAssignmentHistory,recordRoomAssignment} from "./room-assignment-history.js";
import {previewHistoricalAccounting,recordHistoricalAccounting,readHistoricalAccounting} from "./historical-accounting-reconciliation.js";
import {readNcpWithdrawalState,proposeNcpWithdrawal,voteNcpWithdrawal,finalizeNcpWithdrawal} from "./ncp-withdrawal.js";
import {readScrimReviewSuccessors,previewScrimReviewSuccessor,publishScrimReviewSuccessor} from "./scrim-review-successor.js";
import {previewScrimEconomyReconciliation,recordScrimEconomyReconciliation,readScrimEconomyReconciliationRun} from "./scrim-economy-reconciliation.js";
import {previewMatchReplacement,publishMatchReplacement} from "./match-result-replacement.js";
import {readCorrectionReview,recordCorrectionReview} from "./competition-corrections.js";
import {readEligibilityPanel} from "./eligibility-panel.js";
import {readScrimEligibilityPreview} from "./scrim-eligibility-preview.js";
import {readRosterSalaryCap} from "./roster-salary-cap.js";
import {readWeeklySalarySnapshot,readWeeklyPlayerSalary,recordWeeklySalarySnapshot} from "./weekly-salary-snapshot.js";
import {dispatchCompetitionControl,readCompetitionControlRoster,readCompetitionControlHistory,readCompetitionControlLineup} from "./competition-controls.js";
import {getSchedulingAccess as getCompetitionControlAccess,getActiveFranchiseAssignments,projectDashboardAssignments} from "./franchise-access.js";
import {readPlayerSalary,readPlayerSalaryHistory,recordPlayerSalary} from "./player-salary.js";
import {readEloPolicy,recordEloPolicy,initializeEloPlayer,readEloPlayerState,readEloPlayerHistory} from "./scrim-elo-ledger.js";
import {readScrimValidityPolicy,recordScrimValidityPolicy} from "./scrim-validity-policy.js";
import {previewScrimDevelopmentReview,acceptScrimDevelopmentReview} from "./scrim-development-review.js";
import {previewScrimScoringReview,recordScrimScoringReview,readScrimScoringReview} from "./scrim-scoring-review.js";
import {readScrimReconciliation} from "./scrim-reconciliation.js";
import {startCompetitionRebuild,advanceCompetitionRebuild,readCompetitionProjection,readHourlyEligibility} from "./competition-projections.js";
import {readVerificationStaffCase,actOnVerificationCase} from "./match-verification-staff.js";
import {previewVerificationSnapshot,confirmVerificationSnapshot} from "./match-verification-admin.js";
import {handleCalendarAdmin,readCompetitionCalendar,handleFixtureDraftAdmin} from "./scheduling/calendar-http.js";
import { approveRecorderPairing, listRecorderDevices, revokeOwnedRecorderDevice } from "./recorder-pairing.js";
import { recordStaffMatchCompletion,readCompletionState } from "./submission-timing.js";
import { evaluateStoredMatchSubmissions } from "./match-submission-processing.js";
import { publishVerifiedMatch,previewAdministrativePush,publishAdministrativePush } from "./match-publication.js";
import {
  authenticateActivityRequest,
  exchangeActivityCode,
} from "./activity-auth.js";
import {
  canAccessDepartmentItem,
  getActiveStaffAssignments,
  hasLeagueAdminAuthority,
} from "./staff-access.js";
import { requireTmidForDiscord } from "./player-identity.js";
import {
  listStaffInbox,
  updateStaffInboxItem,
} from "./staff-inbox.js";
import {
  activateSeason,
  createSeason,
  getAdminConfig,
  removeSeasonMap,
  setSeasonMap,
  setSeasonRegistrationWindow,
  upsertMap,
} from "./admin-config.js";
import {
  createScheduleProposal,
  forceScheduleMatch,
  postponeScheduledMatch,
  listMatchesForActor,
  respondToScheduleProposal,
} from "./match-scheduling.js";
import {
  readMatchDayState,
  recordMatchConfirmation,
  initiateNcp,
  respondToNcp,
} from "./match-day.js";
import {
  deleteLeagueLabel,
  getAdminLeagueConfig,
  getLeagueSetting,
  getPublicLeagueConfig,
  upsertApplicationQuestion,
  upsertLeagueLabel,
  upsertLeagueSetting,
} from "./league-config.js";
import {
  getApplicationForReview,
  getMyApplication,
  reviewApplication,
  saveApplicationDraft,
  submitApplication,
  withdrawApplication,
} from "./applications.js";
import {
  clearQuarantineCase,
  getMyQuarantineState,
  getQuarantineCaseForReview,
  openManualQuarantineCase,
  submitQuarantineRecoveryAttempt,
} from "./quarantine.js";
import {
  assignFranchiseStaff,
  assignRosterMember,
  createMatch,
  endFranchiseStaffAssignment,
  endRosterMembership,
  getFranchiseAdminConfig,
  upsertFranchise,
} from "./franchise-admin.js";
import {
  reconcileFranchiseDiscord,
} from "./franchise-discord-sync.js";
import {
  assignLeagueStaff,
  bootstrapLeagueAdmin,
  canBootstrapLeagueAdmin,
  endLeagueStaffAssignment,
  getStaffAdminConfig,
  grantLeagueAdmin,
  revokeLeagueAdmin,
  upsertStaffDepartment,
} from "./staff-admin.js";
import {
  checkCommunityMembership,
  reconcileAllDiscordRoles,
  reconcileLeagueDiscordRoles,
  reconcileRoleMappingChange,
  reconcileStaffDiscordRoles,
} from "./discord-role-sync.js";
import { getLeagueOverview } from "./league-public.js";
import {
  LEAGUE_GUILD_ID,
  STAFF_GUILD_ID,
} from "./discord-platform.js";

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
}

function requireDb(env) {
  const db = env?.OPS_CONTROL_DB;
  if (!db) throw new Error("OPS_CONTROL_DB is required");
  return db;
}

function methodNotAllowed() {
  return jsonError("method_not_allowed", 405);
}

function publicPlayer(row) {
  if (!row) return null;
  const tmidNumber = Number(row.tmid_number);

  return {
    tmid: Number.isSafeInteger(tmidNumber) ? `TM${tmidNumber}` : null,
    tmidNumber: Number.isSafeInteger(tmidNumber) ? tmidNumber : null,
    tmName: String(row.tm_name ?? ""),
    displayName: String(row.tm_name ?? row.discord_name ?? ""),
    membershipStatus: String(row.membership_status ?? "inactive"),
  };
}

async function getPlayerForDiscord(db, leagueId, discordUserId) {
  return db
    .prepare(
      `SELECT tmid_number, discord_name, tm_name, membership_status
       FROM player_records
       WHERE league_id = ? AND discord_user_id = ?`,
    )
    .bind(leagueId, discordUserId)
    .first();
}

async function getActiveSeason(db, leagueId) {
  const row = await db
    .prepare(
      `SELECT season_id, name, status, starts_at, ends_at,
              registration_opens_at, registration_closes_at
       FROM seasons
       WHERE league_id = ? AND status = 'active'
       LIMIT 1`,
    )
    .bind(leagueId)
    .first();

  if (!row) return null;

  return {
    seasonId: String(row.season_id),
    name: String(row.name),
    status: String(row.status),
    startsAt: row.starts_at == null ? null : Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
    registrationOpensAt:
      row.registration_opens_at == null ? null : Number(row.registration_opens_at),
    registrationClosesAt:
      row.registration_closes_at == null ? null : Number(row.registration_closes_at),
  };
}

async function getActiveRosterMembership(
  db,
  leagueId,
  seasonId,
  tmidNumber,
) {
  if (!seasonId || !Number.isSafeInteger(tmidNumber)) return null;

  const row = await db
    .prepare(
      `SELECT srm.membership_id, srm.franchise_key, srm.role_key,
              f.display_name, f.short_name
       FROM season_roster_memberships srm
       INNER JOIN franchises f
         ON f.league_id = srm.league_id
        AND f.franchise_key = srm.franchise_key
       WHERE srm.league_id = ?
         AND srm.season_id = ?
         AND srm.tmid_number = ?
         AND srm.status = 'active'
         AND (srm.left_at IS NULL OR srm.left_at > ?)
       LIMIT 1`,
    )
    .bind(leagueId, seasonId, tmidNumber,Math.floor(Date.now()/1000))
    .first();

  if (!row) return null;

  return {
    membershipId: String(row.membership_id),
    franchiseKey: String(row.franchise_key),
    franchiseName: String(row.display_name),
    franchiseShortName: String(row.short_name ?? ""),
    roleKey: String(row.role_key),
  };
}

async function getSeasonRegistration(db, leagueId, seasonId, tmidNumber) {
  if (!seasonId || !Number.isSafeInteger(tmidNumber)) return null;

  const row = await db
    .prepare(
      `SELECT status, registered_at, withdrawn_at, updated_at
       FROM season_registrations
       WHERE league_id = ? AND season_id = ? AND tmid_number = ?`,
    )
    .bind(leagueId, seasonId, tmidNumber)
    .first();

  if (!row) return null;

  return {
    status: String(row.status),
    registeredAt: Number(row.registered_at),
    withdrawnAt: row.withdrawn_at == null ? null : Number(row.withdrawn_at),
    updatedAt: Number(row.updated_at),
  };
}

function registrationWindowState(season, now) {
  if (!season) return "no_active_season";
  if (season.registrationOpensAt != null && now < season.registrationOpensAt) {
    return "not_open";
  }
  if (season.registrationClosesAt != null && now > season.registrationClosesAt) {
    return "closed";
  }
  return "open";
}

async function listActiveSeasonRegistrations(db, leagueId) {
  const activeSeason = await getActiveSeason(db, leagueId);
  if (!activeSeason) {
    return jsonNoStore({
      activeSeason: null,
      registrations: [],
    });
  }

  const result = await db
    .prepare(
      `SELECT sr.tmid_number, sr.status, sr.registered_at, sr.updated_at,
              p.tm_name,
              srm.franchise_key,
              f.display_name AS franchise_name,
              f.short_name AS franchise_short_name
       FROM season_registrations sr
       INNER JOIN player_records p
         ON p.league_id = sr.league_id
        AND p.tmid_number = sr.tmid_number
       LEFT JOIN season_roster_memberships srm
         ON srm.league_id = sr.league_id
        AND srm.season_id = sr.season_id
        AND srm.tmid_number = sr.tmid_number
        AND srm.status = 'active'
       LEFT JOIN franchises f
         ON f.league_id = srm.league_id
        AND f.franchise_key = srm.franchise_key
       WHERE sr.league_id = ?
         AND sr.season_id = ?
         AND sr.status = 'active'
       ORDER BY COALESCE(NULLIF(p.tm_name, ''), printf('TM%d', sr.tmid_number))
                COLLATE NOCASE,
                sr.tmid_number`,
    )
    .bind(leagueId, activeSeason.seasonId)
    .all();

  return jsonNoStore({
    activeSeason,
    registrations: (result?.results ?? []).map((row) => ({
      tmid: `TM${Number(row.tmid_number)}`,
      tmidNumber: Number(row.tmid_number),
      tmName: String(row.tm_name ?? ""),
      status: String(row.status),
      registeredAt: Number(row.registered_at),
      updatedAt: Number(row.updated_at),
      franchiseKey:
        row.franchise_key == null ? null : String(row.franchise_key),
      franchiseName:
        row.franchise_name == null ? null : String(row.franchise_name),
      franchiseShortName:
        row.franchise_short_name == null
          ? null
          : String(row.franchise_short_name),
    })),
  });
}

async function appendAudit(db, {
  leagueId,
  eventType,
  actorDiscordUserId = null,
  actorTmidNumber = null,
  request = null,
  result = null,
}) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at,
        actor_discord_user_id, actor_tmid_number,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      eventType,
      now,
      actorDiscordUserId,
      actorTmidNumber,
      "activity",
      request == null ? null : JSON.stringify(request),
      result == null ? null : JSON.stringify(result),
      now,
    )
    .run();
}

async function activityPrincipal(request, env) {
  const auth = await authenticateActivityRequest(request, env);
  if (!auth.ok) return auth;
  return auth;
}

async function requireLeagueAdmin(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth;

  const db = requireDb(env);
  const [authorized, identity] = await Promise.all([
    hasLeagueAdminAuthority(db, leagueId, auth.principal.userId),
    requireTmidForDiscord(db, leagueId, auth.principal.userId),
  ]);

  if (!authorized || !identity.ok) {
    return {
      ok: false,
      response: jsonError("league_admin_required", 403),
    };
  }

  return {
    ...auth,
    tmidNumber: identity.tmidNumber,
  };
}

async function requireAdministrationStaff(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth;

  const db = requireDb(env);
  const [assignments, isAdmin, identity] = await Promise.all([
    getActiveStaffAssignments(db, leagueId, auth.principal.userId),
    hasLeagueAdminAuthority(db, leagueId, auth.principal.userId),
    requireTmidForDiscord(db, leagueId, auth.principal.userId),
  ]);

  if (
    !identity.ok ||
    !canAccessDepartmentItem(
      assignments,
      "administration",
      "member",
      isAdmin,
    )
  ) {
    return {
      ok: false,
      response: jsonError("administration_staff_required", 403),
    };
  }

  return {
    ...auth,
    tmidNumber: identity.tmidNumber,
  };
}

async function requireSecurityStaff(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth;

  const db = requireDb(env);
  const [assignments, isAdmin, identity] = await Promise.all([
    getActiveStaffAssignments(db, leagueId, auth.principal.userId),
    hasLeagueAdminAuthority(db, leagueId, auth.principal.userId),
    requireTmidForDiscord(db, leagueId, auth.principal.userId),
  ]);

  if (
    !identity.ok ||
    !canAccessDepartmentItem(
      assignments,
      "security",
      "member",
      isAdmin,
    )
  ) {
    return {
      ok: false,
      response: jsonError("security_staff_required", 403),
    };
  }

  return {
    ...auth,
    tmidNumber: identity.tmidNumber,
  };
}

async function getActivityContext(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [
    playerRow,
    staffAssignments,
    activeSeason,
    isAdmin,
    canBootstrapAdmin,
  ] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveStaffAssignments(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
    hasLeagueAdminAuthority(db, leagueId, auth.principal.userId),
    canBootstrapLeagueAdmin(
      env,
      db,
      leagueId,
      auth.principal.userId,
    ),
  ]);

  const player = publicPlayer(playerRow);
  const leagueContext=auth.principal.guildId===LEAGUE_GUILD_ID;
  const franchiseStaff=leagueContext&&player?.membershipStatus==="active"
    ?projectDashboardAssignments(await getActiveFranchiseAssignments(db,leagueId,auth.principal.userId)) : [];
  const [registration, roster] =
    activeSeason && player?.tmidNumber != null
      ? await Promise.all([
          getSeasonRegistration(
            db,
            leagueId,
            activeSeason.seasonId,
            player.tmidNumber,
          ),
          getActiveRosterMembership(
            db,
            leagueId,
            activeSeason.seasonId,
            player.tmidNumber,
          ),
        ])
      : [null, null];

  const serverScope =
    auth.principal.guildId === LEAGUE_GUILD_ID
      ? "league"
      : auth.principal.guildId === STAFF_GUILD_ID
        ? "staff"
        : "unknown";

  return jsonNoStore({
    guildId: auth.principal.guildId,
    serverScope,
    rosterActivityEnabled: leagueContext && franchiseStaff.some(a=>['gm','agm'].includes(a.position)) && String(env.ZENITH_ROSTER_ACTIVITY_ENABLED)==='true',
    availabilityEnabled: leagueContext && String(env.ZENITH_AVAILABILITY_ENABLED)==="true",
    userId: auth.principal.userId,
    displayName: auth.principal.displayName,
    player: player
      ? {
          tmid: player.tmid,
          tmName: player.tmName,
          displayName: player.displayName,
          membershipStatus: player.membershipStatus,
        }
      : null,
    activeSeason,
    registration,
    roster,
    franchiseStaff,
    personalStatisticsExportEnabled: leagueContext && player?.membershipStatus==='active' && env.ZENITH_COMPETITION_ENVIRONMENT==='production' && !env.TEST_CONTROL_DB && !env.TEST_RECORDINGS_BUCKET && String(env.ZENITH_PERSONAL_STAT_EXPORT_ENABLED)==='true',
    playerProfileEnabled: leagueContext && player?.membershipStatus==='active' && String(env.ZENITH_PLAYER_PROFILE_ENABLED)==='true',
    statisticsEnabled: leagueContext && player?.membershipStatus==='active' && String(env.ZENITH_STATISTICS_ENABLED)==='true',
    registrationWindow: registrationWindowState(
      activeSeason,
      Math.floor(Date.now() / 1000),
    ),
    staff: {
      assignments: staffAssignments,
      isStaff: staffAssignments.length > 0,
      isAdmin,
      canBootstrapAdmin,
    },
  });
}

async function getMyRegistration(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  const now = Math.floor(Date.now() / 1000);

  if (!activeSeason) {
    return jsonNoStore({
      activeSeason: null,
      registration: null,
      registrationWindow: "no_active_season",
    });
  }

  if (!player?.tmidNumber) {
    return jsonNoStore({
      activeSeason,
      registration: null,
      registrationWindow: registrationWindowState(activeSeason, now),
      playerRegistered: false,
    });
  }

  return jsonNoStore({
    activeSeason,
    registration: await getSeasonRegistration(
      db,
      leagueId,
      activeSeason.seasonId,
      player.tmidNumber,
    ),
    registrationWindow: registrationWindowState(activeSeason, now),
    playerRegistered: true,
  });
}

async function registerForActiveSeason(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  if (!player?.tmidNumber) {
    return jsonError("player_registration_required", 409);
  }
  if (player.membershipStatus !== "active") {
    return jsonError("league_membership_required", 403);
  }
  if (!activeSeason) {
    return jsonError("no_active_season", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  const window = registrationWindowState(activeSeason, now);
  if (window !== "open") {
    return jsonError(`registration_${window}`, 409, { registrationWindow: window });
  }

  await db
    .prepare(
      `INSERT INTO season_registrations (
        league_id, season_id, tmid_number, status,
        registered_at, withdrawn_at, updated_at
      ) VALUES (?, ?, ?, 'active', ?, NULL, ?)
      ON CONFLICT(league_id, season_id, tmid_number) DO UPDATE SET
        status = 'active',
        registered_at = excluded.registered_at,
        withdrawn_at = NULL,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      activeSeason.seasonId,
      player.tmidNumber,
      now,
      now,
    )
    .run();

  const registration = await getSeasonRegistration(
    db,
    leagueId,
    activeSeason.seasonId,
    player.tmidNumber,
  );

  await appendAudit(db, {
    leagueId,
    eventType: "season.registration.activated",
    actorDiscordUserId: auth.principal.userId,
    actorTmidNumber: player.tmidNumber,
    request: { seasonId: activeSeason.seasonId, tmid: player.tmid },
    result: { status: "active" },
  });

  return jsonNoStore({ status: "ok", activeSeason, registration });
}

async function withdrawFromActiveSeason(request, env, leagueId) {
  const auth = await activityPrincipal(request, env);
  if (!auth.ok) return auth.response;

  const db = requireDb(env);
  const [playerRow, activeSeason] = await Promise.all([
    getPlayerForDiscord(db, leagueId, auth.principal.userId),
    getActiveSeason(db, leagueId),
  ]);

  const player = publicPlayer(playerRow);
  if (!player?.tmidNumber) {
    return jsonError("player_registration_required", 409);
  }
  if (!activeSeason) {
    return jsonError("no_active_season", 409);
  }

  const existing = await getSeasonRegistration(
    db,
    leagueId,
    activeSeason.seasonId,
    player.tmidNumber,
  );
  if (!existing || existing.status !== "active") {
    return jsonNoStore({
      status: "ok",
      activeSeason,
      registration: existing,
      changed: false,
    });
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE season_registrations
       SET status = 'withdrawn', withdrawn_at = ?, updated_at = ?
       WHERE league_id = ? AND season_id = ? AND tmid_number = ?`,
    )
    .bind(
      now,
      now,
      leagueId,
      activeSeason.seasonId,
      player.tmidNumber,
    )
    .run();

  const registration = await getSeasonRegistration(
    db,
    leagueId,
    activeSeason.seasonId,
    player.tmidNumber,
  );

  await appendAudit(db, {
    leagueId,
    eventType: "season.registration.withdrawn",
    actorDiscordUserId: auth.principal.userId,
    request: { seasonId: activeSeason.seasonId, tmid: player.tmid },
    result: { status: "withdrawn" },
  });

  return jsonNoStore({
    status: "ok",
    activeSeason,
    registration,
    changed: true,
  });
}

export async function handleActivityApi(request, url, env, leagueId) {
  if(url.pathname==='/api/activity/my-statistics-export'){
    if(String(env.ZENITH_PERSONAL_STAT_EXPORT_ENABLED)!=='true'||env.ZENITH_COMPETITION_ENVIRONMENT!=='production'||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET)return jsonError('personal_export_disabled',404);
    if(request.method!=='GET')return methodNotAllowed();
    const auth=await authenticateActivityRequest(request,env,{requireFresh:true});
    if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError('league_server_required',403);
    return handlePersonalStatisticsExport(requireDb(env),url,leagueId,auth.principal.userId);
  }
  if(url.pathname==='/api/activity/player-season-profile'){
    if(String(env.ZENITH_PLAYER_PROFILE_ENABLED)!=='true')return jsonError('player_profile_disabled',404);
    if(request.method!=='GET')return methodNotAllowed();
    const auth=await activityPrincipal(request,env);
    if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError('league_server_required',403);
    return handlePlayerSeasonProfile(requireDb(env),url,leagueId,auth.principal.userId);
  }
  const transactionWindowRoute=url.pathname.match(/^\/api\/activity\/admin\/seasons\/([A-Za-z0-9][A-Za-z0-9._:-]{0,63})\/transaction-window$/);
  if(transactionWindowRoute){
    if(!["GET","POST"].includes(request.method))return methodNotAllowed();
    if(request.method==="POST"){const fresh=await authenticateActivityRequest(request,env,{requireFresh:true});if(!fresh.ok)return fresh.response;}
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    try{
      const db=requireDb(env),seasonId=transactionWindowRoute[1];
      if(request.method==="GET")return jsonNoStore(await readTransactionWindow(db,leagueId,seasonId));
      const input=await readPanelJson(request,4096).catch(()=>null);
      return jsonNoStore(await recordTransactionWindow(db,{leagueId,seasonId,actorTmidNumber:auth.tmidNumber,input}));
    }catch(e){const code=String(e?.message??"");if(code==="transaction_season_not_found")return jsonError(code,404);
      if(/^(invalid_transaction_window|invalid_salary_cutoff)$/.test(code))return jsonError(code,400);
      if(code.includes("transaction_window_conflict"))return jsonError("transaction_window_conflict",409);
      return jsonError("transaction_window_unavailable",503);}
  }
  if(url.pathname==="/api/activity/transactions"){
    if(!["GET","POST"].includes(request.method))return methodNotAllowed();
    const auth=await authenticateActivityRequest(request,env,{requireFresh:request.method==="POST"});if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError("league_server_required",403);
    const seasonId=url.searchParams.get("seasonId"),franchiseKey=url.searchParams.get("franchiseKey");
    try{
      const db=requireDb(env),identity=await getPlayerIdentityByDiscord(db,leagueId,auth.principal.userId);
      if(identity?.membershipStatus!=="active"||!Number.isSafeInteger(identity.tmidNumber))return jsonError("transaction_authority_required",403);
      const scope={leagueId,seasonId,franchiseKey,actorTmidNumber:identity.tmidNumber};
      if(request.method==="GET")return jsonNoStore(await readPlayerTransactions(db,scope,{search:url.searchParams.get("search")??""}));
      const input=await readPanelJson(request,4096).catch(()=>null);
      return jsonNoStore(await recordPlayerTransaction(db,scope,input));
    }catch(e){const code=String(e?.message??"");
      if(code.includes("roster_activity_authority_required"))return jsonError("transaction_authority_required",403);
      if(code==="invalid_transaction")return jsonError(code,400);
      const known=code.match(/\b(transaction_[a-z_]+|salary_cap_[a-z_]+)\b/);
      return known?jsonError(known[1],409):jsonError("transaction_unavailable",503);}
  }
  if(url.pathname==='/api/activity/roster-activity'){
    if(String(env.ZENITH_ROSTER_ACTIVITY_ENABLED)!=='true')return jsonError('roster_activity_disabled',404);
    if(!['GET','POST'].includes(request.method))return methodNotAllowed();
    const auth=await authenticateActivityRequest(request,env,{requireFresh:request.method==='POST'});
    if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError('league_server_required',403);
    return handleRosterActivityRequest(request,url,requireDb(env),leagueId,auth.principal.userId);
  }
  if(["/api/activity/statistics","/api/activity/statistics/player","/api/activity/statistics/players","/api/activity/statistics/scrims","/api/activity/statistics/eligibility","/api/activity/statistics/scouting"].includes(url.pathname)){
    if(String(env.ZENITH_STATISTICS_ENABLED)!=="true")return jsonError("statistics_disabled",404);
    if(request.method!=="GET")return methodNotAllowed();
    const auth=await activityPrincipal(request,env);
    if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError("league_server_required",403);
    const db=requireDb(env);
    const player=publicPlayer(await getPlayerForDiscord(db,leagueId,auth.principal.userId));
    if(player?.membershipStatus!=="active")return jsonError("active_player_required",403);
    const profileRoute=url.pathname.endsWith("/player"),searchRoute=url.pathname.endsWith("/players");
    const scrimsRoute=url.pathname.endsWith("/scrims");
    const eligibilityRoute=url.pathname.endsWith("/eligibility");
    const scoutingRoute=url.pathname.endsWith("/scouting");
    const allowed=scoutingRoute?["seasonId","division","stage","window"]:eligibilityRoute?["seasonId","division","stage","scope"]:scrimsRoute?["seasonId","queueKey","policy","window","tmid"]:searchRoute?["search"]:profileRoute?["seasonId","division","stage","tmid","cursor"]:["seasonId","division","stage"];
    if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return jsonError("invalid_statistics_scope",400);
    const seasonId=url.searchParams.get("seasonId"),division=url.searchParams.get("division"),stage=url.searchParams.get("stage");
    try{
      if(scoutingRoute){
        const access=await getCompetitionControlAccess(db,leagueId,auth.principal.userId);
        if(access.actorTmidNumber!==player.tmidNumber)return jsonError("active_player_required",403);
        return jsonNoStore(await readStatisticsScouting(db,{leagueId,seasonId,division,stage,window:url.searchParams.get("window")??"30d"},access));
      }
      if(eligibilityRoute){
        const access=await getCompetitionControlAccess(db,leagueId,auth.principal.userId);
        if(access.actorTmidNumber!==player.tmidNumber)return jsonError("active_player_required",403);
        return jsonNoStore(await readStatisticsEligibility(db,{leagueId,seasonId,division,stage,scope:url.searchParams.get("scope")??"self"},access));
      }
      if(scrimsRoute){
        const tmid=url.searchParams.get("tmid");
        if(tmid!==null&&!/^[1-9]\d{0,15}$/.test(tmid))return jsonError("invalid_statistics_scope",400);
        return jsonNoStore(await readScrimStatistics(db,{leagueId,seasonId,queueKey:url.searchParams.get("queueKey"),policy:url.searchParams.get("policy")??"competitive",window:url.searchParams.get("window")??"season",tmidNumber:tmid===null?null:Number(tmid)}));
      }
      if(searchRoute)return jsonNoStore(await searchStatisticsPlayers(db,leagueId,url.searchParams.get("search")));
      if(profileRoute){
        const tmid=url.searchParams.get("tmid");
        if(!/^[1-9]\d{0,15}$/.test(tmid??""))return jsonError("invalid_statistics_scope",400);
        return jsonNoStore(await readStatisticsPlayer(db,{leagueId,seasonId,division,stage},{tmidNumber:Number(tmid),cursor:url.searchParams.get("cursor")}));
      }
      if(division===null&&stage===null){
        const catalog=await readStatisticsCatalog(db,leagueId,seasonId);
        const access=await getCompetitionControlAccess(db,leagueId,auth.principal.userId);
        const season=catalog.seasons.find(s=>s.seasonId===catalog.seasonId);
        const scoutingDivisions=access.actorTmidNumber===player.tmidNumber&&["registration","active"].includes(season?.status)?catalog.divisions.filter(d=>canScoutDivision(access,catalog.seasonId,d)):[];
        return jsonNoStore({...catalog,scoutingDivisions});
      }
      return jsonNoStore(await readLeagueStatistics(db,{leagueId,seasonId,division,stage}));
    }catch(e){
      if(e.message==="invalid_statistics_scope")return jsonError(e.message,400);
      if(e.message==="statistics_scouting_access_required")return jsonError(e.message,403);
      if(e.message==="statistics_team_access_required")return jsonError(e.message,403);
      if(e.message==="statistics_scope_unavailable")return jsonError(e.message,404);
      return jsonError("statistics_unavailable",503);
    }
  }

  if (["/api/activity/practice-availability/mine","/api/activity/practice-availability/team"].includes(url.pathname)) {
    const auth=await authenticateActivityRequest(request,env,{requireFresh:true});
    if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError("league_server_required",403);
    return handlePracticeAvailability(request,url,requireDb(env),leagueId,auth.principal.userId);
  }
  const fixtureAvailability=url.pathname.match(/^\/api\/activity\/availability\/fixtures\/([^/]+)$/);
  if (fixtureAvailability||["/api/activity/availability/mine","/api/activity/availability/team"].includes(url.pathname)) {
    if (String(env.ZENITH_AVAILABILITY_ENABLED)!=="true") return jsonError("availability_disabled",404);
    const auth=await authenticateActivityRequest(request,env,{requireFresh:request.method!=="GET"});
    if(!auth.ok)return auth.response;
    if(auth.principal.guildId!==LEAGUE_GUILD_ID)return jsonError("league_server_required",403);
    if(fixtureAvailability){
      let matchId;try{matchId=decodeURIComponent(fixtureAvailability[1]);}catch{return jsonError("invalid_match_id",400);}
      return handleFixtureAvailability(request,url,requireDb(env),leagueId,auth.principal.userId,matchId);
    }
    return handleAvailability(request,url,requireDb(env),leagueId,auth.principal.userId);
  }
  const destinationDrafts=await handleDiscordDestinationDrafts(request,url,env,leagueId);
  if(destinationDrafts)return destinationDrafts;
  const scrimRead=await handleActivityScrimRead(request,url,env,leagueId);
  if(scrimRead)return scrimRead;
  if (url.pathname === "/api/activity/token") {
    return request.method === "POST"
      ? exchangeActivityCode(request, env)
      : methodNotAllowed();
  }

  if (url.pathname === "/api/activity/recorder/pairing/approve") {
    if(request.method!=="POST")return methodNotAllowed();
    const auth=await authenticateActivityRequest(request,env,{requireFresh:true});
    if(!auth.ok)return auth.response;
    const code=request.headers.get("X-Zenith-Pairing-Code")??"";
    return approveRecorderPairing(env,leagueId,auth.principal.userId,code);
  }

  if (url.pathname === "/api/activity/recorder/devices") {
    if(request.method!=="GET")return methodNotAllowed();
    const auth=await authenticateActivityRequest(request,env,{requireFresh:true});
    if(!auth.ok)return auth.response;
    return listRecorderDevices(env,leagueId,auth.principal.userId);
  }
  const recorderDevice=url.pathname.match(/^\/api\/activity\/recorder\/devices\/([0-9a-f]{32})\/revoke$/);
  if(recorderDevice){
    if(request.method!=="POST")return methodNotAllowed();
    const auth=await authenticateActivityRequest(request,env,{requireFresh:true});
    if(!auth.ok)return auth.response;
    return revokeOwnedRecorderDevice(env,leagueId,auth.principal.userId,recorderDevice[1]);
  }

  if (url.pathname === "/api/activity/context") {
    return request.method === "GET"
      ? getActivityContext(request, env, leagueId)
      : methodNotAllowed();
  }

  if (url.pathname === "/api/activity/quarantine") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();

    return getMyQuarantineState(
      requireDb(env),
      leagueId,
      auth.principal.userId,
    );
  }

  if (url.pathname === "/api/activity/quarantine/recovery") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    return submitQuarantineRecoveryAttempt(
      request,
      requireDb(env),
      leagueId,
      auth.principal.userId,
    );
  }

  if (url.pathname === "/api/activity/security/quarantine") {
    const auth = await requireSecurityStaff(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    return openManualQuarantineCase(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
    );
  }

  const quarantineReview = url.pathname.match(
    /^\/api\/activity\/security\/quarantine\/([^/]+)$/,
  );
  if (quarantineReview) {
    const auth = await requireSecurityStaff(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();

    let caseId;
    try {
      caseId = decodeURIComponent(quarantineReview[1]);
    } catch {
      return jsonError("invalid_quarantine_case_id", 400);
    }

    return getQuarantineCaseForReview(
      requireDb(env),
      leagueId,
      caseId,
    );
  }

  const quarantineClear = url.pathname.match(
    /^\/api\/activity\/security\/quarantine\/([^/]+)\/clear$/,
  );
  if (quarantineClear) {
    const auth = await requireSecurityStaff(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let caseId;
    try {
      caseId = decodeURIComponent(quarantineClear[1]);
    } catch {
      return jsonError("invalid_quarantine_case_id", 400);
    }

    return clearQuarantineCase(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      caseId,
    );
  }

  if(url.pathname==="/api/activity/admin/scrims/room-pool"){
    if(url.search)return jsonError("invalid_room_pool_edit",400);
    if(!["GET","POST"].includes(request.method))return methodNotAllowed();
    if(request.method==="POST"){const fresh=await authenticateActivityRequest(request,env,{requireFresh:true});if(!fresh.ok)return fresh.response;}
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    return handleScrimRoomPoolAdmin(request,requireDb(env),leagueId,auth.tmidNumber);
  }
  if(url.pathname==="/api/activity/admin/scrims/ffa-configuration"){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(url.search)return jsonError("invalid_scrim_ffa_config",400);
    if(!["GET","POST"].includes(request.method))return methodNotAllowed();
    const input=request.method==="POST"?await readPanelJson(request,16384).catch(()=>null):undefined;
    if(request.method==="POST"&&!input)return jsonError("invalid_scrim_ffa_config",400);
    try{return jsonNoStore(await sandboxFfaConfigAdmin(env,leagueId,auth.principal.userId,auth.tmidNumber,input));}
    catch(e){const code=e?.message;return code==="scrim_ffa_config_changed"?jsonError(code,409):code==="invalid_scrim_ffa_config"?jsonError(code,400):jsonError("scrim_ffa_config_unavailable",503);}
  }

  if (url.pathname === "/api/activity/admin/community-membership/reconcile") {
    if (request.method !== "POST") return methodNotAllowed();
    const auth=await requireLeagueAdmin(request,env,leagueId);
    if(!auth.ok)return auth.response;
    let body;
    try{body=await request.json();}catch{return jsonError("invalid_json",400);}
    if(body?.confirm!==true)return jsonError("confirmation_required",400);
    const mode=body.mode??"discover";
    if(!["discover","known"].includes(mode))return jsonError("invalid_reconciliation_mode",400);
    const fn=mode==="known"?reconcileKnownCommunityMembersPage:reconcileCommunityMembershipPage;
    const result=await fn(env,requireDb(env),leagueId,{after:String(body.after??"0"),limit:body.limit??(mode==="known"?20:100)});
    return jsonNoStore(result,result.ok?200:503);
  }

  if (url.pathname === "/api/activity/application" || url.pathname === "/api/activity/registration/seasons") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    const db = requireDb(env);
    const now = Math.floor(Date.now() / 1000);
    const membership = await checkCommunityMembership(env, db, leagueId, auth.principal.userId);
    if (url.pathname.endsWith("/seasons")) {
      if (request.method !== "GET") return methodNotAllowed();
      const result = await db.prepare(
        `SELECT season_id, name, status, registration_opens_at, registration_closes_at
         FROM seasons WHERE league_id = ? AND status IN ('active','registration','planned')
         ORDER BY starts_at, season_id`
      ).bind(leagueId).all();
      return jsonNoStore({ membership: { ok: membership.ok, member: membership.member }, seasons: (result.results ?? []).map(row => ({
        seasonId: row.season_id, name: row.name, status: row.status,
        registrationWindow: row.status === "planned" && row.registration_opens_at == null ? "not_open" :
          registrationWindowState({registrationOpensAt: row.registration_opens_at, registrationClosesAt: row.registration_closes_at}, now),
      })) });
    }
    const seasonId = String(url.searchParams.get("seasonId") ?? "").trim();
    if (!seasonId) return jsonError("season_selection_required", 400);
    const season = await db.prepare(
      `SELECT season_id, status, registration_opens_at, registration_closes_at FROM seasons
       WHERE league_id = ? AND season_id = ?`
    ).bind(leagueId, seasonId).first();
    if (!season) return jsonError("season_not_found", 404);
    if (request.method === "GET") {
      return getMyApplication(db, leagueId, auth.principal.userId, seasonId);
    }
    if (request.method === "DELETE") {
      return withdrawApplication(db, leagueId, auth.principal.userId, seasonId, env);
    }
    if (request.method !== "PUT" && request.method !== "POST") return methodNotAllowed();
    if (!membership.ok) return jsonError("membership_verification_unavailable", 503);
    if (!membership.member) return jsonError("community_member_role_required", 403);
    if (!["active","registration","planned"].includes(season.status)) return jsonError("registration_closed", 409);
    const window = season.status === "planned" && season.registration_opens_at == null ? "not_open" :
      registrationWindowState({registrationOpensAt: season.registration_opens_at, registrationClosesAt: season.registration_closes_at}, now);
    if (window !== "open") return jsonError(`registration_${window}`, 409);
    if (request.method === "PUT") {
      return saveApplicationDraft(request, db, leagueId, auth.principal.userId, auth.principal.displayName, seasonId);
    }
    return submitApplication(request, db, leagueId, auth.principal.userId, auth.principal.displayName, env, seasonId);
  }

  if (url.pathname === "/api/activity/config") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();
    return jsonNoStore(
      await getPublicLeagueConfig(requireDb(env), leagueId),
    );
  }

  const completionRoute = url.pathname.match(/^\/api\/activity\/admin\/matches\/([A-Za-z0-9._:-]{1,96})\/completion$/);
  if (completionRoute) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    const matchId = completionRoute[1], db = requireDb(env);
    if (request.method === "GET") {
      const state=await readCompletionState(db,leagueId,matchId);
      return state?jsonNoStore(state):jsonError("match_not_found",404);
    }
    if (request.method !== "POST") return methodNotAllowed();
    const body = await request.json().catch(()=>null);
    if (body?.confirm !== true) return jsonError("confirmation_required",400);
    try {
      return jsonNoStore(await recordStaffMatchCompletion(db,{leagueId,matchId,actorTmidNumber:auth.tmidNumber,completedAt:body.completedAt,expectedRevision:body.expectedRevision,expectedScheduleVersion:body.expectedScheduleVersion,reason:body.reason}));
    } catch(error) {
      const code=error.message;
      if(code==="invalid_completion_request")return jsonError(code,400);
      if(code==="league_admin_required")return jsonError(code,403);
      if(["completion_revision_conflict","completion_schedule_conflict","match_not_completable"].includes(code))return jsonError(code,409);
      console.error("Completion update failed");
      return jsonError("completion_update_failed",503);
    }
  }

  if(url.pathname==="/api/activity/admin/competition/projection"||url.pathname==="/api/activity/admin/competition/eligibility-cache"){
    const auth=await requireLeagueAdmin(request,env,leagueId);
    if(!auth.ok)return auth.response;
    const db=requireDb(env);
    try{
      const scope={leagueId,seasonId:url.searchParams.get("seasonId"),division:url.searchParams.get("division"),stage:url.searchParams.get("stage")};
      if(url.pathname.endsWith("/eligibility-cache")){
        if(request.method!=="GET")return methodNotAllowed();
        if(![scope.seasonId,scope.division].every(x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,96}$/.test(x)))return jsonError("invalid_projection_scope",400);
        return jsonNoStore(await readHourlyEligibility(db,scope));
      }
      if(request.method==="GET")return jsonNoStore(await readCompetitionProjection(db,scope));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      if(input?.confirm!==true)return jsonError("projection_confirmation_required",400);
      if(input.action==="start")return jsonNoStore(await startCompetitionRebuild(db,scope));
      if(input.action==="advance")return jsonNoStore(await advanceCompetitionRebuild(db,env.RECORDINGS_BUCKET,{leagueId,jobId:input.jobId}));
      return jsonError("invalid_projection_action",400);
    }catch(error){
      const code=error.message;
      if(["invalid_projection_scope","invalid_projection_job"].includes(code))return jsonError(code,400);
      if(code==="projection_job_not_found")return jsonError(code,404);
      if(["projection_scope_unconfigured","projection_inputs_changed","projection_size_limit","projection_event_limit","projection_page_mismatch"].includes(code))return jsonError(code,409);
      return jsonError("competition_projection_unavailable",503);
    }
  }

  const competitionControl=url.pathname.match(/^\/api\/activity\/competition\/controls(?:\/([a-z-]+))?$/);
  if(competitionControl){
    const auth=await activityPrincipal(request,env);if(!auth.ok)return auth.response;
    const db=requireDb(env),access=await getCompetitionControlAccess(db,leagueId,auth.principal.userId);
    if(!access.actorTmidNumber)return jsonError("zenith_identity_required",403);
    const action=competitionControl[1]??"roster-view";
    try{
      if(request.method==="GET"){
        if(action==="eligibility-panel")return jsonNoStore(await readEligibilityPanel(db,{leagueId,seasonId:url.searchParams.get("seasonId"),division:url.searchParams.get("division"),scope:url.searchParams.get("scope"),access}));
        if(action==="roster-view")return jsonNoStore(await readCompetitionControlRoster(db,{leagueId,seasonId:url.searchParams.get("seasonId"),division:url.searchParams.get("division"),access}));
        if(action==="suspension-history")return jsonNoStore(await readCompetitionControlHistory(db,{leagueId,actorTmidNumber:access.actorTmidNumber,tmidNumber:Number(url.searchParams.get("tmidNumber")),before:url.searchParams.has("beforeRecordedAt")?{recordedAt:Number(url.searchParams.get("beforeRecordedAt")),suspensionId:url.searchParams.get("beforeSuspensionId")}:null}));
        if(action==="lineup-view")return jsonNoStore(await readCompetitionControlLineup(db,{leagueId,actorTmidNumber:access.actorTmidNumber,matchId:url.searchParams.get("matchId")}));
        return jsonError("invalid_competition_control_action",400);
      }
      if(request.method!=="POST")return methodNotAllowed();
      const body=await request.json().catch(()=>null);
      return jsonNoStore(await dispatchCompetitionControl(db,env.RECORDINGS_BUCKET,{leagueId,actorTmidNumber:access.actorTmidNumber,action,body}));
    }catch(error){
      const code=String(error?.message??"");
      const capCode=code.match(/\b(salary_cap_(?:invalid_roster|historical_write_blocked|snapshot_required|exceeded|salary_missing))\b/)?.[1];
      if(capCode)return jsonError(capCode,409);
      if(["league_admin_required","suspension_staff_required","substitute_authority_required"].includes(code))return jsonError(code,403);
      if(/^invalid_[a-z_]+$/.test(code))return jsonError(code,400);
      if(code==="competition_control_match_not_found")return jsonError(code,404);
      if(code!=="competition_control_unavailable"&&/^(competition_|suspension_|substitute_|lineup_|roster_displacement_|displaced_eligibility_|reinstatement_|eligibility_|permission_|verification_|season_)[a-z_]+$/.test(code))return jsonError(code,409);
      return jsonError("competition_control_unavailable",503);
    }
  }

  const roomInterruptionRoute=url.pathname.match(/^\/api\/activity\/admin\/room-interruptions\/([A-Za-z0-9._:-]{1,120})$/);
  if(roomInterruptionRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,scrimId:roomInterruptionRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await readRoomInterruptionAuthorizationContext(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await authorizeRoomInterruption(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(code==="invalid_room_interruption_authorization")return jsonError(code,400);if(code==="room_interruption_authorization_conflict")return jsonError(code,409);return jsonError("room_interruption_authorization_unavailable",503);}
  }
  const playerRoomRoute=url.pathname.match(/^\/api\/activity\/(matches|scrims)\/([A-Za-z0-9._:-]{1,120})\/room-access$/);
  if(playerRoomRoute){
    const auth=await activityPrincipal(request,env);if(!auth.ok)return auth.response;
    if(request.method!=="GET")return methodNotAllowed();
    try{return jsonNoStore(await readPlayerRoomAccess(requireDb(env),{leagueId,sessionKind:playerRoomRoute[1]==="matches"?"match":"scrim",sessionId:playerRoomRoute[2],discordUserId:auth.principal.userId}));}
    catch(e){const code=e?.message;if(code==="room_participant_required")return jsonError(code,403);if(code==="invalid_player_room_scope")return jsonError(code,400);if(code==="player_room_context_changed")return jsonError(code,409);return jsonError("room_access_unavailable",503);}
  }
  const pickBanTeamAdmin=url.pathname.match(/^\/api\/activity\/admin\/pick-ban-team\/([A-Za-z0-9._:-]{1,120})$/);
  const pickBanTeamRoute=url.pathname.match(/^\/api\/activity\/matches\/([A-Za-z0-9._:-]{1,120})\/pick-ban$/);
  if(pickBanTeamAdmin||pickBanTeamRoute){
    const auth=pickBanTeamAdmin?await requireLeagueAdmin(request,env,leagueId):await activityPrincipal(request,env);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,matchId:(pickBanTeamAdmin??pickBanTeamRoute)[1]};
    try{
      if(pickBanTeamAdmin){if(request.method==="GET")return jsonNoStore(await readMatchPickBanTeamAdmin(db,{...args,actorTmidNumber:auth.tmidNumber}));if(request.method!=="POST")return methodNotAllowed();const input=await request.json().catch(()=>null);return jsonNoStore(input?.operation==="lock"?await lockMatchPickBanMaps(db,{...args,actorTmidNumber:auth.tmidNumber,input}):await authorizeMatchPickBanTeamSession(db,{...args,actorTmidNumber:auth.tmidNumber,input}));}
      const a={...args,discordUserId:auth.principal.userId};
      if(request.method==="GET")return jsonNoStore(await readMatchPickBanForTeam(db,a));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await actMatchPickBanForTeam(db,{...a,input:await request.json().catch(()=>null)}));
    }catch(e){const code=e?.message;if(["league_admin_required","franchise_authority_required"].includes(code))return jsonError(code,403);if(code==="pick_ban_match_not_found")return jsonError(code,404);if(typeof code==="string"&&code.startsWith("invalid_pick_ban_"))return jsonError(code,400);if(typeof code==="string"&&code.startsWith("pick_ban_"))return jsonError(code,409);return jsonError("pick_ban_team_unavailable",503);}
  }
  const pickBanDraftRoute=url.pathname.match(/^\/api\/activity\/admin\/pick-ban-drafts\/([A-Za-z0-9._:-]{1,120})$/);
  if(pickBanDraftRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,matchId:pickBanDraftRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await readMatchPickBanDraft(db,{...args,...(url.searchParams.has("scheduleVersion")?{scheduleVersion:Number(url.searchParams.get("scheduleVersion"))}:{})}));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await writeMatchPickBanDraft(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(code==="pick_ban_match_not_found")return jsonError(code,404);if(typeof code==="string"&&code.startsWith("invalid_pick_ban_"))return jsonError(code,400);if(typeof code==="string"&&code.startsWith("pick_ban_"))return jsonError(code,409);return jsonError("pick_ban_draft_unavailable",503);}
  }
  const roomAccessDraftRoute=url.pathname.match(/^\/api\/activity\/admin\/room-access-drafts\/([A-Za-z0-9._:-]{1,120})\/([A-Za-z0-9._:-]{1,120})(?:\/scrims\/([A-Za-z0-9._:-]{1,120}))?$/);
  if(roomAccessDraftRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,seasonId:roomAccessDraftRoute[1],policyId:roomAccessDraftRoute[2],actorTmidNumber:auth.tmidNumber};
    try{
      if(roomAccessDraftRoute[3]){
        if(request.method!=="GET")return methodNotAllowed();
        return jsonNoStore(await previewFrozenScrimRoomAccess(db,{...args,scrimId:roomAccessDraftRoute[3],policyRevision:Number(url.searchParams.get("revision"))}));
      }
      if(request.method==="GET")return jsonNoStore(await readRoomAccessDraft(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await recordRoomAccessDraft(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(typeof code==="string"&&code.startsWith("invalid_room_access_draft"))return jsonError(code,400);if(typeof code==="string"&&code.startsWith("room_access_draft_"))return jsonError(code,409);return jsonError("room_access_draft_unavailable",503);}
  }
  const roomAssignmentRoute=url.pathname.match(/^\/api\/activity\/admin\/room-assignments\/matches\/([A-Za-z0-9._:-]{1,120})$/);
  if(roomAssignmentRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,sessionKind:"match",sessionId:roomAssignmentRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await readRoomAssignmentHistory(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await recordRoomAssignment(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(code==="room_assignment_session_not_found")return jsonError(code,404);if(["invalid_room_assignment","invalid_room_assignment_scope"].includes(code))return jsonError(code,400);if(typeof code==="string"&&/^room_assignment_[a-z_]+$/.test(code))return jsonError(code,409);return jsonError("room_assignment_unavailable",503);}
  }
  const successorRoute=url.pathname.match(/^\/api\/activity\/admin\/corrections\/scrim\/([A-Za-z0-9._:-]{1,120})\/review-successor(?:\/(preview))?$/);
  if(successorRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,scrimId:successorRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET"&&!successorRoute[2])return jsonNoStore(await readScrimReviewSuccessors(db,env.RECORDINGS_BUCKET,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      if(successorRoute[2])return jsonNoStore(await previewScrimReviewSuccessor(db,env.RECORDINGS_BUCKET,{...args,selection:input?.selection}));
      const result=await publishScrimReviewSuccessor(db,env.RECORDINGS_BUCKET,{...args,input});
      // Review publication remains authoritative; an optional cache failure must not report a failed review.
      if(String(env.ZENITH_STATISTICS_ENABLED)==="true")try{await materializeScrimStatistics(db,env.RECORDINGS_BUCKET,args);}catch{console.warn("scrim_statistics_refresh_pending");}
      return jsonNoStore(result);
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(code==="correction_target_not_found")return jsonError(code,404);if(["invalid_scrim_round_selection","invalid_scrim_successor_confirmation"].includes(code))return jsonError(code,400);if(typeof code==="string"&&/^(scrim_successor_|correction_context_changed)[a-z_]*$/.test(code))return jsonError(code,409);return jsonError("scrim_successor_unavailable",503);}
  }
  const historicalRoute=url.pathname.match(/^\/api\/activity\/admin\/historical-accounting\/(match|salary)\/([A-Za-z0-9._:-]{1,120})(?:\/([1-9][0-9]{0,15})\/([A-Za-z0-9._:-]{1,120}))?(?:\/(preview))?$/);
  if(historicalRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),kind=historicalRoute[1],args={leagueId,actorTmidNumber:auth.tmidNumber,targetKind:kind,...(kind==="match"?{matchId:historicalRoute[2]}:{seasonId:historicalRoute[2],calendarRevision:Number(historicalRoute[3]),weekKey:historicalRoute[4]})};
    try{
      if(kind==="match"&&historicalRoute[3]||kind==="salary"&&!historicalRoute[3])return jsonError("invalid_historical_accounting_scope",400);
      if(request.method==="GET"&&!historicalRoute[5])return jsonNoStore(url.searchParams.has("revision")?await readHistoricalAccounting(db,{...args,revision:Number(url.searchParams.get("revision"))}):await previewHistoricalAccounting(db,env.RECORDINGS_BUCKET,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      return jsonNoStore(historicalRoute[5]?await previewHistoricalAccounting(db,env.RECORDINGS_BUCKET,{...args,selection:input?.selection}):await recordHistoricalAccounting(db,env.RECORDINGS_BUCKET,{...args,input}));
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(["historical_accounting_target_not_found","historical_accounting_review_not_found"].includes(code))return jsonError(code,404);if(typeof code==="string"&&/^invalid_(historical_accounting_|salary_cutoff)[a-z_]*$/.test(code))return jsonError(code,400);if(typeof code==="string"&&/^historical_accounting_[a-z_]+$/.test(code))return jsonError(code,409);return jsonError("historical_accounting_unavailable",503);}
  }
  const economyReconciliationRoute=url.pathname.match(/^\/api\/activity\/admin\/economy-reconciliation\/([A-Za-z0-9._:-]{1,120})$/);
  if(economyReconciliationRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,seasonId:economyReconciliationRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(url.searchParams.has("revision")?await readScrimEconomyReconciliationRun(db,{...args,revision:Number(url.searchParams.get("revision"))}):await previewScrimEconomyReconciliation(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await recordScrimEconomyReconciliation(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(["economy_reconciliation_season_not_found","economy_reconciliation_run_not_found"].includes(code))return jsonError(code,404);if(["invalid_economy_reconciliation_scope","invalid_economy_reconciliation_confirmation"].includes(code))return jsonError(code,400);if(typeof code==="string"&&/^economy_reconciliation_[a-z_]+$/.test(code))return jsonError(code,409);return jsonError("economy_reconciliation_unavailable",503);}
  }
  const ncpWithdrawalAdmin=url.pathname.match(/^\/api\/activity\/admin\/corrections\/match\/([A-Za-z0-9._:-]{1,120})\/ncp-withdrawal$/);
  if(ncpWithdrawalAdmin){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,matchId:ncpWithdrawalAdmin[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await readNcpWithdrawalState(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      if(input?.action==="propose")return jsonNoStore(await proposeNcpWithdrawal(db,env.RECORDINGS_BUCKET,{...args,input}));
      if(input?.action==="finalize")return jsonNoStore(await finalizeNcpWithdrawal(db,env.RECORDINGS_BUCKET,{...args,input}));
      return jsonError("invalid_ncp_withdrawal_confirmation",400);
    }catch(e){const code=e?.message;if(code==="league_admin_required")return jsonError(code,403);if(code==="invalid_ncp_withdrawal_confirmation")return jsonError(code,400);if(typeof code==="string"&&/^(ncp_withdrawal_|correction_)[a-z_]*$/.test(code))return jsonError(code,409);return jsonError("ncp_withdrawal_unavailable",503);}
  }
  const replacementRoute=url.pathname.match(/^\/api\/activity\/admin\/corrections\/match\/([A-Za-z0-9._:-]{1,120})\/replacement(?:\/(preview))?$/);
  if(replacementRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,targetId:replacementRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET"&&!replacementRoute[2])return jsonNoStore(await previewMatchReplacement(db,env.RECORDINGS_BUCKET,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      return jsonNoStore(replacementRoute[2]?await previewMatchReplacement(db,env.RECORDINGS_BUCKET,{...args,adjudicationSelection:input?.adjudicationSelection??null}):await publishMatchReplacement(db,env.RECORDINGS_BUCKET,{...args,input}));
    }catch(e){
      const code=e?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="correction_target_not_found")return jsonError(code,404);
      if(["invalid_replacement_confirmation","invalid_adjudication_selection"].includes(code))return jsonError(code,400);
      if(typeof code==="string"&&/^(replacement_|correction_context_changed|verification_inputs_changed)[a-z_]*$/.test(code))return jsonError(code,409);
      return jsonError("replacement_unavailable",503);
    }
  }
  const correctionRoute=url.pathname.match(/^\/api\/activity\/admin\/corrections\/(match|scrim)\/([A-Za-z0-9._:-]{1,120})$/);
  if(correctionRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,targetKind:correctionRoute[1],targetId:correctionRoute[2],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await readCorrectionReview(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await recordCorrectionReview(db,env.RECORDINGS_BUCKET,{...args,input:await request.json().catch(()=>null)}));
    }catch(e){
      const code=e?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="correction_target_not_found")return jsonError(code,404);
      if(["invalid_correction_scope","invalid_correction_confirmation"].includes(code))return jsonError(code,400);
      if(["correction_context_changed","correction_original_source_unconfirmed","ncp_withdrawal_finalized"].includes(code))return jsonError(code,409);
      return jsonError("correction_review_unavailable",503);
    }
  }

  const pointsPreviewRoute=url.pathname.match(/^\/api\/activity\/admin\/scrim-eligibility\/([A-Za-z0-9._:-]{1,120})\/([A-Za-z0-9._:-]{1,120})\/players\/([1-9][0-9]{0,15})$/);
  if(pointsPreviewRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(request.method!=="GET")return methodNotAllowed();
    try{
      return jsonNoStore(await readScrimEligibilityPreview(requireDb(env),{leagueId,seasonId:pointsPreviewRoute[1],division:pointsPreviewRoute[2],tmidNumber:Number(pointsPreviewRoute[3]),asOf:url.searchParams.has("asOf")?Number(url.searchParams.get("asOf")):Math.floor(Date.now()/1000)}));
    }catch(error){
      const code=error?.message;
      if(code==="invalid_scrim_eligibility_scope")return jsonError(code,400);
      if(code==="scrim_eligibility_player_not_found")return jsonError(code,404);
      if(code==="scrim_eligibility_context_changed")return jsonError(code,409);
      return jsonError("scrim_eligibility_unavailable",503);
    }
  }

  const capRoute=url.pathname.match(/^\/api\/activity\/admin\/salary\/([A-Za-z0-9._:-]{1,120})\/weeks\/([1-9][0-9]{0,15})\/([A-Za-z0-9._:-]{1,120})\/caps\/([A-Za-z0-9._:-]{1,120})\/([A-Za-z0-9._:-]{1,120})$/);
  if(capRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(request.method!=="GET")return methodNotAllowed();
    try{
      return jsonNoStore(await readRosterSalaryCap(requireDb(env),{leagueId,seasonId:capRoute[1],calendarRevision:Number(capRoute[2]),weekKey:capRoute[3],division:capRoute[4],franchiseKey:capRoute[5],asOf:Number(url.searchParams.get("asOf"))}));
    }catch(error){
      const code=error?.message;
      if(code==="invalid_salary_cap_scope")return jsonError(code,400);
      if(code==="salary_cap_context_changed")return jsonError(code,409);
      return jsonError("salary_cap_unavailable",503);
    }
  }

  const weeklySalaryRoute=url.pathname.match(/^\/api\/activity\/admin\/salary\/([A-Za-z0-9._:-]{1,120})\/weeks\/([1-9][0-9]{0,15})\/([A-Za-z0-9._:-]{1,120})$/);
  if(weeklySalaryRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,seasonId:weeklySalaryRoute[1],calendarRevision:Number(weeklySalaryRoute[2]),weekKey:weeklySalaryRoute[3],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET"){
        const number=(name,fallback)=>url.searchParams.has(name)?Number(url.searchParams.get(name)):fallback;
        if(url.searchParams.has("tmid"))return jsonNoStore(await readWeeklyPlayerSalary(db,{...args,tmidNumber:number("tmid",null)}));
        return jsonNoStore(await readWeeklySalarySnapshot(db,args,{afterTmid:number("afterTmid",0),limit:number("limit",50)}));
      }
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await recordWeeklySalarySnapshot(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(["invalid_salary_snapshot_scope","invalid_salary_cutoff","invalid_salary_snapshot_confirmation"].includes(code))return jsonError(code,400);
      if(code==="salary_snapshot_conflict")return jsonError(code,409);
      return jsonError("salary_snapshot_unavailable",503);
    }
  }

  const settlementRoute=url.pathname.match(/^\/api\/activity\/admin\/season-rating\/([A-Za-z0-9][A-Za-z0-9._:-]{0,119})\/settlement-readiness$/);
  if(settlementRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(request.method!=="GET")return methodNotAllowed();
    if(url.search)return jsonError("invalid_season_settlement_input",400);
    try{return jsonNoStore(await readSeasonSettlementReadiness(requireDb(env),{leagueId,seasonId:settlementRoute[1],actorTmidNumber:auth.tmidNumber}));}
    catch(e){
      if(e?.message==="league_admin_required")return jsonError(e.message,403);
      if(e?.message==="season_settlement_scope_unavailable")return jsonError(e.message,404);
      if(e?.message==="invalid_season_settlement_input")return jsonError(e.message,400);
      return jsonError("season_settlement_readiness_unavailable",503);
    }
  }

  const seasonalRatingRoute=url.pathname.match(/^\/api\/activity\/admin\/season-rating\/([A-Za-z0-9._:-]{1,120})\/players\/([1-9][0-9]{0,15})\/state$/);
  if(seasonalRatingRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(request.method!=="GET")return methodNotAllowed();
    if(url.search)return jsonError("invalid_season_ffa_scope",400);
    try{return jsonNoStore(await readSeasonFfaRating(requireDb(env),{leagueId,seasonId:seasonalRatingRoute[1],tmidNumber:Number(seasonalRatingRoute[2])}));}
    catch(e){return e?.message==="invalid_season_ffa_scope"?jsonError(e.message,400):jsonError("season_rating_state_unavailable",503);}
  }

  const openingPolicyRoute=url.pathname.match(/^\/api\/activity\/admin\/season-rating\/([A-Za-z0-9._:-]{1,120})\/policy$/);
  const openingSeedRoute=url.pathname.match(/^\/api\/activity\/admin\/season-rating\/([A-Za-z0-9._:-]{1,120})\/players\/([1-9][0-9]{0,15})(?:\/(preview))?$/);
  if(openingPolicyRoute||openingSeedRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const preview=openingSeedRoute?.[3]==="preview";
    if(url.search)return jsonError("invalid_season_rating_input",400);
    if(preview?request.method!=="POST":!["GET","POST"].includes(request.method))return methodNotAllowed();
    if(request.method==="POST"&&!preview&&env.SEASON_RATING_OPENING_ENABLED!=="true")return jsonError("season_rating_opening_disabled",403);
    const db=requireDb(env),args={leagueId,seasonId:(openingPolicyRoute??openingSeedRoute)[1],actorTmidNumber:auth.tmidNumber};
    try{
      const input=request.method==="POST"?await readPanelJson(request,65536).catch(()=>null):undefined;
      if(openingPolicyRoute)return jsonNoStore(request.method==="GET"?await readSeasonRatingOpeningPolicy(db,args):await recordSeasonRatingOpeningPolicy(db,{...args,input}));
      const player={...args,tmidNumber:Number(openingSeedRoute[2])};
      return jsonNoStore(preview?await previewSeasonRatingSeed(db,{...player,input}):request.method==="GET"?await readSeasonRatingSeed(db,player):await recordSeasonRatingSeed(db,{...player,input}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(["invalid_season_rating_input","invalid_placement_input","invalid_ffa_elo_policy"].includes(code))return jsonError(code,400);
      if(code==="placement_scope_unavailable")return jsonError(code,404);
      if(["season_rating_opening_conflict","season_rating_seed_conflict","season_rating_policy_required"].includes(code))return jsonError(code,409);
      return jsonError("season_rating_opening_unavailable",503);
    }
  }

  const placementRoute=url.pathname.match(/^\/api\/activity\/admin\/placement\/([A-Za-z0-9._:-]{1,120})\/players\/([1-9][0-9]{0,15})\/preview$/);
  if(placementRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(request.method!=="POST")return methodNotAllowed();
    if(url.search)return jsonError("invalid_placement_input",400);
    try{
      const input=await readPanelJson(request,65536).catch(()=>null);
      return jsonNoStore(await previewPlayerInitialPlacement(requireDb(env),{leagueId,seasonId:placementRoute[1],tmidNumber:Number(placementRoute[2]),actorTmidNumber:auth.tmidNumber,input}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="invalid_placement_input")return jsonError(code,400);
      if(code==="placement_scope_unavailable")return jsonError(code,404);
      return jsonError("placement_preview_unavailable",503);
    }
  }

  const salaryRoute=url.pathname.match(/^\/api\/activity\/admin\/salary\/([A-Za-z0-9._:-]{1,120})\/players\/([1-9][0-9]{0,15})(?:\/(history))?$/);
  if(salaryRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,seasonId:salaryRoute[1],tmidNumber:Number(salaryRoute[2]),actorTmidNumber:auth.tmidNumber};
    try{
      const queryNumber=(name,fallback)=>url.searchParams.has(name)?Number(url.searchParams.get(name)):fallback;
      if(salaryRoute[3]){
        if(request.method!=="GET")return methodNotAllowed();
        return jsonNoStore(await readPlayerSalaryHistory(db,args,{beforeRevision:queryNumber("beforeRevision",null),limit:queryNumber("limit",50)}));
      }
      if(request.method==="GET")return jsonNoStore(await readPlayerSalary(db,args,{asOf:queryNumber("asOf",Math.floor(Date.now()/1000))}));
      if(request.method!=="POST")return methodNotAllowed();
      return jsonNoStore(await recordPlayerSalary(db,{...args,input:await request.json().catch(()=>null)}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(["invalid_salary_scope","invalid_salary_value","invalid_salary_confirmation"].includes(code))return jsonError(code,400);
      if(code==="salary_revision_conflict")return jsonError(code,409);
      return jsonError("salary_history_unavailable",503);
    }
  }

  const eloPolicyRoute=url.pathname.match(/^\/api\/activity\/admin\/elo\/([A-Za-z0-9._:-]{1,120})\/policy$/);
  const eloPlayerRoute=url.pathname.match(/^\/api\/activity\/admin\/elo\/([A-Za-z0-9._:-]{1,120})\/players\/([1-9][0-9]{0,15})(?:\/(history|initialize))?$/);
  if(eloPolicyRoute||eloPlayerRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,seasonId:(eloPolicyRoute??eloPlayerRoute)[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(eloPolicyRoute){
        if(request.method==="GET")return jsonNoStore({latest:await readEloPolicy(db,args),effective:await readEloPolicy(db,args,Math.floor(Date.now()/1000))});
        if(request.method!=="POST")return methodNotAllowed();
        return jsonNoStore(await recordEloPolicy(db,{...args,input:await request.json().catch(()=>null)}));
      }
      const player={...args,tmidNumber:Number(eloPlayerRoute[2])},action=eloPlayerRoute[3];
      if(action==="initialize"){
        if(request.method!=="POST")return methodNotAllowed();
        return jsonNoStore(await initializeEloPlayer(db,{...player,input:await request.json().catch(()=>null)}));
      }
      if(request.method!=="GET")return methodNotAllowed();
      const queryNumber=(name,fallback)=>url.searchParams.has(name)?Number(url.searchParams.get(name)):fallback;
      if(action==="history")return jsonNoStore(await readEloPlayerHistory(db,player,{beforeSequence:queryNumber("beforeSequence",null),limit:queryNumber("limit",50)}));
      return jsonNoStore(await readEloPlayerState(db,player,{asOf:queryNumber("asOf",Math.floor(Date.now()/1000))}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(["invalid_elo_scope","invalid_elo_policy","invalid_elo_confirmation"].includes(code))return jsonError(code,400);
      if(["elo_policy_revision_conflict","elo_policy_required","elo_seed_context_changed","elo_player_already_initialized"].includes(code))return jsonError(code,409);
      return jsonError("elo_ledger_unavailable",503);
    }
  }

  const scrimValidityRoute=url.pathname.match(/^\/api\/activity\/admin\/scrim-validity\/([A-Za-z0-9._:-]{1,120})\/([A-Za-z0-9._:-]{1,120})\/(competitive|casual|development)$/);
  if(scrimValidityRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,seasonId:scrimValidityRoute[1],queueKey:scrimValidityRoute[2],kind:scrimValidityRoute[3],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore({latest:await readScrimValidityPolicy(db,args),effective:await readScrimValidityPolicy(db,args,Math.floor(Date.now()/1000))});
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      return jsonNoStore(await recordScrimValidityPolicy(db,{...args,input}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(["invalid_scrim_validity_scope","invalid_scrim_validity_policy","invalid_scrim_validity_confirmation","invalid_scrim_scoring_policy"].includes(code))return jsonError(code,400);
      if(code==="scrim_validity_revision_conflict")return jsonError(code,409);
      return jsonError("scrim_validity_unavailable",503);
    }
  }

  const scrimDevelopmentReview=url.pathname.match(/^\/api\/activity\/admin\/scrims\/([A-Za-z0-9._:-]{1,120})\/development-review$/);
  if(scrimDevelopmentReview){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,scrimId:scrimDevelopmentReview[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await previewScrimDevelopmentReview(db,env.RECORDINGS_BUCKET,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      return jsonNoStore(await acceptScrimDevelopmentReview(db,env.RECORDINGS_BUCKET,{...args,input}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="scrim_not_found")return jsonError(code,404);
      if(["invalid_scrim_identity","invalid_scrim_review_confirmation"].includes(code))return jsonError(code,400);
      if(["scrim_review_context_changed","scrim_review_already_recorded","scrim_review_requirements_unresolved"].includes(code))return jsonError(code,409);
      return jsonError("scrim_review_unavailable",503);
    }
  }

  const ffaObservationReviewRoute=url.pathname.match(/^\/api\/activity\/admin\/scrims\/([A-Za-z0-9._:-]{1,120})\/ffa-observation-review(?:\/(preview))?$/);
  if(ffaObservationReviewRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(url.search)return jsonError("invalid_scrim_identity",400);
    const db=requireDb(env),args={leagueId,scrimId:ffaObservationReviewRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET"&&!ffaObservationReviewRoute[2])return jsonNoStore(await readFfaObservationReview(db,env.RECORDINGS_BUCKET,args));
      if(request.method!=="POST")return methodNotAllowed();
      if(ffaObservationReviewRoute[2])return jsonNoStore(await previewFfaObservationReview(db,env.RECORDINGS_BUCKET,args));
      const input=await readPanelJson(request,16384).catch(()=>null);
      return jsonNoStore(await recordFfaObservationReview(db,env.RECORDINGS_BUCKET,{...args,input}));
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="scrim_not_found")return jsonError(code,404);
      if(["invalid_scrim_identity","invalid_scrim_ffa_review_confirmation"].includes(code))return jsonError(code,400);
      if(["scrim_ffa_review_context_changed","scrim_ffa_review_already_recorded","scrim_ffa_review_receipts_changed"].includes(code))return jsonError(code,409);
      return jsonError("scrim_ffa_review_unavailable",503);
    }
  }

  const scoringReviewRoute=url.pathname.match(/^\/api\/activity\/admin\/scrims\/([A-Za-z0-9._:-]{1,120})\/scoring-review(?:\/(preview))?$/);
  if(scoringReviewRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,scrimId:scoringReviewRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET"&&!scoringReviewRoute[2])return jsonNoStore(await readScrimScoringReview(db,env.RECORDINGS_BUCKET,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      if(scoringReviewRoute[2])return jsonNoStore(await previewScrimScoringReview(db,env.RECORDINGS_BUCKET,{...args,selection:input?.selection}));
      const result=await recordScrimScoringReview(db,env.RECORDINGS_BUCKET,{...args,input});
      // Review publication remains authoritative; an optional cache failure must not report a failed review.
      if(String(env.ZENITH_STATISTICS_ENABLED)==="true")try{await materializeScrimStatistics(db,env.RECORDINGS_BUCKET,args);}catch{console.warn("scrim_statistics_refresh_pending");}
      return jsonNoStore(result);
    }catch(error){
      const code=error?.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="scrim_not_found")return jsonError(code,404);
      if(["invalid_scrim_identity","invalid_scrim_round_selection","invalid_scrim_scoring_review_confirmation"].includes(code))return jsonError(code,400);
      if(["scrim_scoring_review_context_changed","scrim_scoring_review_already_recorded","scrim_scoring_review_requirements_unresolved"].includes(code))return jsonError(code,409);
      return jsonError("scrim_scoring_review_unavailable",503);
    }
  }

  const scoringPreviewRoute=url.pathname.match(/^\/api\/activity\/admin\/scrims\/([A-Za-z0-9._:-]{1,120})\/scoring-preview$/);
  if(scoringPreviewRoute){
    if(request.method!=="POST")return methodNotAllowed();
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    const input=await request.json().catch(()=>null);
    if(!Number.isSafeInteger(input?.expectedRevision)||input.expectedRevision<0||!Array.isArray(input.selection)||input.selection.length>32||input.selection.some(m=>!Array.isArray(m?.rounds)||m.rounds.length>512))return jsonError("invalid_scrim_round_selection",400);
    try{
      const result=await readScrimReconciliation(requireDb(env),env.RECORDINGS_BUCKET,{leagueId,scrimId:scoringPreviewRoute[1],scoringSelection:input.selection});
      if(result.evidenceRevision!==input.expectedRevision)return jsonError("scrim_review_context_changed",409);
      return jsonNoStore({scrimId:result.scrimId,evidenceRevision:result.evidenceRevision,validityPolicy:result.validityPolicy,scoringPreview:result.scoringPreview,acceptanceReady:false,competitiveCreditAllowed:false});
    }catch(error){
      if(error?.message==="scrim_not_found")return jsonError("scrim_not_found",404);
      return jsonError("scrim_scoring_preview_unavailable",503);
    }
  }

  const scrimReview=url.pathname.match(/^\/api\/activity\/admin\/scrims\/([A-Za-z0-9._:-]{1,120})\/reconciliation$/);
  if(scrimReview){
    if(request.method!=="GET")return methodNotAllowed();
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    try{return jsonNoStore(await readScrimReconciliation(requireDb(env),env.RECORDINGS_BUCKET,{leagueId,scrimId:scrimReview[1]}));}
    catch(error){
      if(error?.message==="scrim_not_found")return jsonError("scrim_not_found",404);
      if(error?.message==="invalid_scrim_identity")return jsonError("invalid_scrim_identity",400);
      return jsonError("scrim_reconciliation_unavailable",503);
    }
  }

  const snapshotRoute = url.pathname.match(/^\/api\/activity\/admin\/matches\/([A-Za-z0-9._:-]{1,96})\/verification\/snapshot$/);
  if(snapshotRoute){
    const auth=await requireLeagueAdmin(request,env,leagueId);
    if(!auth.ok)return auth.response;
    const db=requireDb(env),args={leagueId,matchId:snapshotRoute[1],actorTmidNumber:auth.tmidNumber};
    try{
      if(request.method==="GET")return jsonNoStore(await previewVerificationSnapshot(db,args));
      if(request.method!=="POST")return methodNotAllowed();
      const input=await request.json().catch(()=>null);
      return jsonNoStore(await confirmVerificationSnapshot(db,{...args,input}));
    }catch(error){
      const code=error.message;
      if(code==="league_admin_required")return jsonError(code,403);
      if(code==="match_not_found")return jsonError(code,404);
      if(["invalid_snapshot_confirmation","historical_attestation_required"].includes(code))return jsonError(code,400);
      if(["snapshot_requirements_unresolved","verification_inputs_changed"].includes(code))return jsonError(code,409);
      return jsonError("verification_snapshot_unavailable",503);
    }
  }

  const verificationRoute = url.pathname.match(/^\/api\/activity\/admin\/matches\/([^/]+)\/verification(?:\/(publish|refresh|push-preview|push|staff-action))?$/);
  if (verificationRoute) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    const matchId = decodeURIComponent(verificationRoute[1]);
    if (!/^[A-Za-z0-9._:-]{1,96}$/.test(matchId)) return jsonError("invalid_match_id", 400);
    const db = requireDb(env);
    if (!verificationRoute[2]) {
      if (request.method !== "GET") return methodNotAllowed();
      const evaluation = await evaluateStoredMatchSubmissions(db, {leagueId, matchId, persist:false,bucket:env.RECORDINGS_BUCKET});
      const storedCase = await db.prepare("SELECT case_id,status,revision,config_version,staff_inbox_item_id,input_revision FROM match_verification_cases WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
      return jsonNoStore({matchId,evaluation,storedCase:storedCase??null,staffCase:await readVerificationStaffCase(db,leagueId,matchId)});
    }
    if (request.method !== "POST") return methodNotAllowed();
    const body=await request.json().catch(()=>null);
    const action=verificationRoute[2];
    if(action==="staff-action"){
      try{return jsonNoStore(await actOnVerificationCase(db,{leagueId,matchId,actorTmidNumber:auth.tmidNumber,input:body}));}
      catch(error){
       const code=error.message;
       if(code==="league_admin_required")return jsonError(code,403);
       if(code==="invalid_staff_case_action")return jsonError(code,400);
       if(["verification_staff_case_missing","verification_staff_case_changed","invalid_staff_case_transition","verification_case_already_claimed","verification_case_not_owned"].includes(code))return jsonError(code,409);
       return jsonError("verification_action_unavailable",503);
      }
    }
    if(action==="refresh"||action==="push-preview"||action==="push"){
      try{
        const args={leagueId,matchId,actorTmidNumber:auth.tmidNumber,bucket:env.RECORDINGS_BUCKET};
        if(action==="refresh"){
          if(body?.confirm!==true)return jsonError("confirmation_required",400);
          return jsonNoStore(await evaluateStoredMatchSubmissions(db,{...args,persist:true}));
        }
        if(action==="push-preview")return jsonNoStore(await previewAdministrativePush(db,{...args,sourceSubmissionId:body?.sourceSubmissionId}));
        return jsonNoStore(await publishAdministrativePush(db,{...args,input:body}));
      }catch(error){
        const code=error.message;
        if(code==="league_admin_required")return jsonError(code,403);
        if(["invalid_source_receipt","invalid_push_confirmation"].includes(code))return jsonError(code,400);
        if(["verification_inputs_changed","administrative_push_blocked","already_published_or_conditions_changed","match_not_publishable"].includes(code))return jsonError(code,409);
        return jsonError("verification_action_unavailable",503);
      }
    }
    const expectedRevision=body?.expectedRevision;
    if (!Number.isSafeInteger(expectedRevision)||expectedRevision<1 || body?.confirm !== true) return jsonError("confirmation_and_case_revision_required",400);
    try {
      const result=await publishVerifiedMatch(db,{leagueId,matchId,actorTmidNumber:auth.tmidNumber,expectedRevision,bucket:env.RECORDINGS_BUCKET});
      return jsonNoStore(result);
    } catch(error) {
      console.error("Match publication denied",error);
      return jsonError("match_publication_conditions_not_met",409);
    }
  }

  if (url.pathname === "/api/activity/admin/bootstrap") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    return bootstrapLeagueAdmin(
      env,
      requireDb(env),
      leagueId,
      auth.principal.userId,
    );
  }

  if (url.pathname === "/api/activity/admin/staff") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();

    return getStaffAdminConfig(
      requireDb(env),
      leagueId,
    );
  }

  if (url.pathname === "/api/activity/admin/departments") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    return upsertStaffDepartment(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
    );
  }

  const departmentStaff = url.pathname.match(
    /^\/api\/activity\/admin\/departments\/([^/]+)\/staff$/,
  );
  if (departmentStaff) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let departmentKey;
    try {
      departmentKey = decodeURIComponent(departmentStaff[1]);
    } catch {
      return jsonError("invalid_department_key", 400);
    }

    return assignLeagueStaff(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      departmentKey,
    );
  }

  const staffAssignmentEnd = url.pathname.match(
    /^\/api\/activity\/admin\/staff-assignments\/([^/]+)$/,
  );
  if (staffAssignmentEnd) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "DELETE") return methodNotAllowed();

    let assignmentId;
    try {
      assignmentId = decodeURIComponent(staffAssignmentEnd[1]);
    } catch {
      return jsonError("invalid_assignment_id", 400);
    }

    return endLeagueStaffAssignment(
      env,
      requireDb(env),
      leagueId,
      assignmentId,
    );
  }

  if (url.pathname === "/api/activity/admin/league-admins") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    return grantLeagueAdmin(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
    );
  }

  const leagueAdminRevoke = url.pathname.match(
    /^\/api\/activity\/admin\/league-admins\/([1-9]\d*)$/,
  );
  if (leagueAdminRevoke) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "DELETE") return methodNotAllowed();

    return revokeLeagueAdmin(
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      Number(leagueAdminRevoke[1]),
    );
  }

  if (url.pathname === "/api/activity/admin/role-sync/league") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    const result = await reconcileLeagueDiscordRoles(
      env,
      requireDb(env),
      leagueId,
    );

    return jsonNoStore({
      status: "ok",
      ...result,
    });
  }

  if (url.pathname === "/api/activity/admin/role-sync/staff") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    const result = await reconcileStaffDiscordRoles(
      env,
      requireDb(env),
      leagueId,
    );

    return jsonNoStore({
      status: "ok",
      ...result,
    });
  }

  if (url.pathname === "/api/activity/admin/role-sync") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    const result = await reconcileAllDiscordRoles(
      env,
      requireDb(env),
      leagueId,
    );

    return jsonNoStore({
      status: "ok",
      ...result,
    });
  }

  if (url.pathname === "/api/activity/admin/presentation") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();

    const config = await getAdminLeagueConfig(requireDb(env), leagueId);
    const betaState = await sandboxScrimAdmin(env,leagueId,auth.principal.userId,auth.tmidNumber);
    config.settings[BETA_SCRIM_SETTING]=betaState??"unavailable";
    config.settingDefinitions={...config.settingDefinitions,[BETA_SCRIM_SETTING]:{...config.settingDefinitions["scrim.operational_state"],label:"Closed beta scrim operations (isolated sandbox)",defaultValue:"unavailable",options:[...(betaState===null?[{value:"unavailable",label:"Unavailable — state not confirmed"}]:[]),...config.settingDefinitions["scrim.operational_state"].options]}};
    return jsonNoStore(config);
  }

  const adminSetting = url.pathname.match(
    /^\/api\/activity\/admin\/settings\/([^/]+)$/,
  );
  if (adminSetting) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "PUT") return methodNotAllowed();

    let settingKey;
    try {
      settingKey = decodeURIComponent(adminSetting[1]);
    } catch {
      return jsonError("invalid_setting_key", 400);
    }

    if(settingKey===BETA_SCRIM_SETTING){
      let body;try{body=await request.json();}catch{return jsonError("invalid_json",400);}
      if(!body||Object.keys(body).join(",")!=="value"||!["enabled","paused","disabled"].includes(body.value))return jsonError("invalid_setting_choice",400);
      const state=await sandboxScrimAdmin(env,leagueId,auth.principal.userId,auth.tmidNumber,body.value);
      return state===null?jsonError("beta_scrim_state_unconfirmed",503):jsonNoStore({status:"ok",settingKey,value:state});
    }
    const db = requireDb(env);
    const previousValue = await getLeagueSetting(
      db,
      leagueId,
      settingKey,
    );

    const response = await upsertLeagueSetting(
      request,
      db,
      leagueId,
      auth.tmidNumber,
      settingKey,
    );

    if (response.ok && settingKey.startsWith("discord.role.") && settingKey !== "discord.role.testing" && settingKey !== "discord.role.league_member") {
      const nextValue = await getLeagueSetting(
        db,
        leagueId,
        settingKey,
      );
      await reconcileRoleMappingChange(
        env,
        db,
        leagueId,
        settingKey,
        previousValue,
        nextValue,
      );
    }

    return response;
  }

  const adminLabel = url.pathname.match(
    /^\/api\/activity\/admin\/labels\/([^/]+)$/,
  );
  if (adminLabel) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;

    let labelKey;
    try {
      labelKey = decodeURIComponent(adminLabel[1]);
    } catch {
      return jsonError("invalid_label_key", 400);
    }

    if (request.method === "PUT") {
      return upsertLeagueLabel(
        request,
        requireDb(env),
        leagueId,
        auth.tmidNumber,
        labelKey,
      );
    }

    if (request.method === "DELETE") {
      return deleteLeagueLabel(
        requireDb(env),
        leagueId,
        labelKey,
      );
    }

    return methodNotAllowed();
  }

  const adminQuestion = url.pathname.match(
    /^\/api\/activity\/admin\/application-questions\/([^/]+)$/,
  );
  if (adminQuestion) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "PUT") return methodNotAllowed();

    let questionKey;
    try {
      questionKey = decodeURIComponent(adminQuestion[1]);
    } catch {
      return jsonError("invalid_question_key", 400);
    }

    return upsertApplicationQuestion(
      request,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      questionKey,
    );
  }

  if (url.pathname === "/api/activity/league") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();

    return getLeagueOverview(
      requireDb(env),
      leagueId,
    );
  }

  const matchDay = url.pathname.match(
    /^\/api\/activity\/matches\/([^/]+)\/match-day$/,
  );
  if (matchDay) {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    const matchId = decodeURIComponent(matchDay[1]);
    if (request.method !== "GET") return methodNotAllowed();
    return readMatchDayState(requireDb(env), leagueId, matchId, env.RECORDINGS_BUCKET);
  }

  const checkin = url.pathname.match(
    /^\/api\/activity\/matches\/([^/]+)\/checkin$/,
  );
  if (checkin) {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();
    return recordMatchConfirmation(request, requireDb(env), leagueId,
      auth.principal.userId, decodeURIComponent(checkin[1]));
  }

  const matchNcp = url.pathname.match(
    /^\/api\/activity\/matches\/([^/]+)\/ncp$/,
  );
  if (matchNcp) {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();
    return initiateNcp(request, requireDb(env), leagueId,
      auth.principal.userId, decodeURIComponent(matchNcp[1]), env);
  }

  const ncpWithdrawalVote=url.pathname.match(/^\/api\/activity\/matches\/([^/]+)\/ncp-withdrawal\/vote$/);
  if(ncpWithdrawalVote){
    const auth=await activityPrincipal(request,env);if(!auth.ok)return auth.response;
    if(request.method!=="POST")return methodNotAllowed();
    try{return jsonNoStore(await voteNcpWithdrawal(requireDb(env),{leagueId,matchId:decodeURIComponent(ncpWithdrawalVote[1]),discordUserId:auth.principal.userId,input:await request.json().catch(()=>null)}));}
    catch(e){const code=e?.message;if(code==="franchise_authority_required")return jsonError(code,403);if(code==="invalid_ncp_withdrawal_confirmation")return jsonError(code,400);if(typeof code==="string"&&/^ncp_withdrawal_[a-z_]+$/.test(code))return jsonError(code,409);return jsonError("ncp_withdrawal_unavailable",503);}
  }
  const matchNcpResponse = url.pathname.match(
    /^\/api\/activity\/matches\/([^/]+)\/ncp\/respond$/,
  );
  if (matchNcpResponse) {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();
    return respondToNcp(request, requireDb(env), leagueId,
      auth.principal.userId, decodeURIComponent(matchNcpResponse[1]), env);
  }

  if (url.pathname === "/api/activity/matches") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();
    return listMatchesForActor(
      requireDb(env),
      leagueId,
      auth.principal.userId,
      url,
    );
  }

  const matchProposal = url.pathname.match(
    /^\/api\/activity\/matches\/([^/]+)\/schedule-proposals$/,
  );
  if (matchProposal) {
    const auth = await authenticateActivityRequest(request,env,{requireFresh:String(env.ZENITH_AVAILABILITY_ENABLED)==="true"});
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let matchId;
    try {
      matchId = decodeURIComponent(matchProposal[1]);
    } catch {
      return jsonError("invalid_match_id", 400);
    }

    return createScheduleProposal(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.principal.userId,
      matchId,
    );
  }

  const proposalResponse = url.pathname.match(
    /^\/api\/activity\/schedule-proposals\/([^/]+)\/respond$/,
  );
  if (proposalResponse) {
    const auth = await authenticateActivityRequest(request,env,{requireFresh:String(env.ZENITH_AVAILABILITY_ENABLED)==="true"});
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let proposalId;
    try {
      proposalId = decodeURIComponent(proposalResponse[1]);
    } catch {
      return jsonError("invalid_proposal_id", 400);
    }

    return respondToScheduleProposal(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.principal.userId,
      proposalId,
    );
  }

  const forceSchedule = url.pathname.match(
    /^\/api\/activity\/matches\/([^/]+)\/force-schedule$/,
  );
  if (forceSchedule) {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let matchId;
    try {
      matchId = decodeURIComponent(forceSchedule[1]);
    } catch {
      return jsonError("invalid_match_id", 400);
    }

    return forceScheduleMatch(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.principal.userId,
      matchId,
    );
  }

  const postpone=url.pathname.match(/^\/api\/activity\/matches\/([^/]+)\/postpone$/);
  if(postpone){
    if(request.method!=="POST")return methodNotAllowed();
    const auth=await activityPrincipal(request,env);
    if(!auth.ok)return auth.response;
    let matchId;
    try{matchId=decodeURIComponent(postpone[1]);}catch{return jsonError("invalid_match_id",400);}
    return postponeScheduledMatch(request,env,requireDb(env),leagueId,auth.principal.userId,matchId);
  }

  if (url.pathname === "/api/activity/admin/franchises") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;

    if (request.method === "GET") {
      return getFranchiseAdminConfig(
        requireDb(env),
        leagueId,
      );
    }

    if (request.method === "POST") {
      return upsertFranchise(
        request,
        env,
        requireDb(env),
        leagueId,
        auth.tmidNumber,
      );
    }

    return methodNotAllowed();
  }

  const franchiseDiscordSync = url.pathname.match(
    /^\/api\/activity\/admin\/franchises\/([^/]+)\/discord-sync$/,
  );
  if (franchiseDiscordSync) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let franchiseKey;
    try {
      franchiseKey = decodeURIComponent(franchiseDiscordSync[1]);
    } catch {
      return jsonError("invalid_franchise_key", 400);
    }

    const result = await reconcileFranchiseDiscord(
      env,
      requireDb(env),
      leagueId,
      franchiseKey,
    );

    return jsonNoStore({
      status: "ok",
      ...result,
    });
  }

  const franchiseRoster = url.pathname.match(
    /^\/api\/activity\/admin\/franchises\/([^/]+)\/roster$/,
  );
  if (franchiseRoster) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let franchiseKey;
    try {
      franchiseKey = decodeURIComponent(franchiseRoster[1]);
    } catch {
      return jsonError("invalid_franchise_key", 400);
    }

    return assignRosterMember(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      franchiseKey,
    );
  }

  const rosterMembershipEnd = url.pathname.match(
    /^\/api\/activity\/admin\/roster-memberships\/([^/]+)$/,
  );
  if (rosterMembershipEnd) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "DELETE") return methodNotAllowed();

    let membershipId;
    try {
      membershipId = decodeURIComponent(rosterMembershipEnd[1]);
    } catch {
      return jsonError("invalid_roster_membership_id", 400);
    }

    return endRosterMembership(
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      membershipId,
    );
  }

  const franchiseStaff = url.pathname.match(
    /^\/api\/activity\/admin\/franchises\/([^/]+)\/staff$/,
  );
  if (franchiseStaff) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let franchiseKey;
    try {
      franchiseKey = decodeURIComponent(franchiseStaff[1]);
    } catch {
      return jsonError("invalid_franchise_key", 400);
    }

    return assignFranchiseStaff(
      request,
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      franchiseKey,
    );
  }

  const franchiseStaffEnd = url.pathname.match(
    /^\/api\/activity\/admin\/franchise-staff\/([^/]+)$/,
  );
  if (franchiseStaffEnd) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "DELETE") return methodNotAllowed();

    let assignmentId;
    try {
      assignmentId = decodeURIComponent(franchiseStaffEnd[1]);
    } catch {
      return jsonError("invalid_assignment_id", 400);
    }

    return endFranchiseStaffAssignment(
      env,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      assignmentId,
    );
  }

  if (url.pathname === "/api/activity/admin/matches") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    return createMatch(
      request,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
    );
  }

  if(url.pathname==="/api/activity/admin/recorder-whitelist"||url.pathname==="/api/activity/admin/recorder-rooms"){
    const auth=await requireLeagueAdmin(request,env,leagueId);if(!auth.ok)return auth.response;
    if(url.pathname.endsWith("/recorder-whitelist"))return handleRecorderWhitelistAdmin(request,requireDb(env),leagueId,auth.tmidNumber);
    if(request.method!=="GET")return methodNotAllowed();
    return jsonNoStore(await readRecorderRoomAvailability(requireDb(env),leagueId,{staff:true}));
  }

  if (url.pathname === "/api/activity/admin/config") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();
    return getAdminConfig(requireDb(env), leagueId);
  }

  if (url.pathname === "/api/activity/admin/registrations") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();
    return listActiveSeasonRegistrations(requireDb(env), leagueId);
  }

  const draftAdmin=url.pathname.match(/^\/api\/activity\/admin\/fixtures\/(drafts|draft-preview|draft-publish|draft-cancel|import-preview|import|fixture-list|audit|fixture-action|delivery|delivery-retry)$/);
  if(draftAdmin){
    const auth=await requireLeagueAdmin(request,env,leagueId);
    if(!auth.ok)return auth.response;
    return handleFixtureDraftAdmin(request,requireDb(env),leagueId,auth.tmidNumber,draftAdmin[1]);
  }
  const calendarAdmin=url.pathname.match(/^\/api\/activity\/admin\/seasons\/([A-Za-z0-9][A-Za-z0-9._:-]{0,63})\/(calendar|fixtures\/preview|fixtures\/publish|fixtures\/backups|fixtures\/backup-load|fixtures\/backup-compare)$/);
  if(calendarAdmin){
    const auth=await requireLeagueAdmin(request,env,leagueId);
    if(!auth.ok)return auth.response;
    return handleCalendarAdmin(request,requireDb(env),leagueId,calendarAdmin[1],auth.tmidNumber,calendarAdmin[2].split("/").pop());
  }
  const calendarRead=url.pathname.match(/^\/api\/activity\/seasons\/([A-Za-z0-9][A-Za-z0-9._:-]{0,63})\/calendar$/);
  if(calendarRead){
    if(request.method!=="GET")return methodNotAllowed();
    const auth=await activityPrincipal(request,env);
    if(!auth.ok)return auth.response;
    return readCompetitionCalendar(requireDb(env),leagueId,calendarRead[1]);
  }

  if (url.pathname === "/api/activity/admin/seasons") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();
    return createSeason(
      request,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
    );
  }

  const seasonActivate = url.pathname.match(
    /^\/api\/activity\/admin\/seasons\/([^/]+)\/activate$/,
  );
  if (seasonActivate) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let seasonId;
    try {
      seasonId = decodeURIComponent(seasonActivate[1]);
    } catch {
      return jsonError("invalid_season_id", 400);
    }

    return activateSeason(
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      seasonId,
    );
  }

  const seasonRegistrationWindow = url.pathname.match(
    /^\/api\/activity\/admin\/seasons\/([^/]+)\/registration-window$/,
  );
  if (seasonRegistrationWindow) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "PUT") return methodNotAllowed();

    let seasonId;
    try {
      seasonId = decodeURIComponent(seasonRegistrationWindow[1]);
    } catch {
      return jsonError("invalid_season_id", 400);
    }

    return setSeasonRegistrationWindow(
      request,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
      seasonId,
    );
  }

  if (url.pathname === "/api/activity/admin/maps") {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();
    return upsertMap(
      request,
      requireDb(env),
      leagueId,
      auth.tmidNumber,
    );
  }

  const seasonMap = url.pathname.match(
    /^\/api\/activity\/admin\/seasons\/([^/]+)\/maps\/([^/]+)$/,
  );
  if (seasonMap) {
    const auth = await requireLeagueAdmin(request, env, leagueId);
    if (!auth.ok) return auth.response;

    let seasonId;
    let mapId;
    try {
      seasonId = decodeURIComponent(seasonMap[1]);
      mapId = decodeURIComponent(seasonMap[2]);
    } catch {
      return jsonError("invalid_season_map_path", 400);
    }

    if (request.method === "PUT") {
      return setSeasonMap(
        request,
        requireDb(env),
        leagueId,
        auth.tmidNumber,
        seasonId,
        mapId,
      );
    }

    if (request.method === "DELETE") {
      return removeSeasonMap(
        requireDb(env),
        leagueId,
        auth.tmidNumber,
        seasonId,
        mapId,
        String(url.searchParams.get("round") ?? ""),
      );
    }

    return methodNotAllowed();
  }

  const staffApplication = url.pathname.match(
    /^\/api\/activity\/staff\/applications\/([^/]+)$/,
  );
  if (staffApplication) {
    let applicationId;
    try {
      applicationId = decodeURIComponent(staffApplication[1]);
    } catch {
      return jsonError("invalid_application_id", 400);
    }

    const principal=await activityPrincipal(request,env);
    if(!principal.ok)return principal.response;
    const db=requireDb(env);
    const [assignments,isAdmin,identity,application]=await Promise.all([
      getActiveStaffAssignments(db,leagueId,principal.principal.userId),
      hasLeagueAdminAuthority(db,leagueId,principal.principal.userId),
      requireTmidForDiscord(db,leagueId,principal.principal.userId),
      db.prepare("SELECT season_id FROM applications WHERE league_id=? AND application_id=?").bind(leagueId,applicationId).first(),
    ]);
    if(!identity.ok||(!isAdmin&&!assignments.length))return jsonError("staff_access_required",403);
    if(!application)return jsonError("application_not_found",404);
    if(application.season_id==null&&!canAccessDepartmentItem(assignments,"administration","member",isAdmin))
      return jsonError("administration_staff_required",403);
    const auth={...principal,tmidNumber:identity.tmidNumber};

    if (request.method === "GET") {
      return getApplicationForReview(
        requireDb(env),
        leagueId,
        applicationId,
      );
    }

    if (request.method === "POST") {
      return reviewApplication(
        request,
        env,
        requireDb(env),
        leagueId,
        auth.principal.userId,
        auth.tmidNumber,
        applicationId,
      );
    }

    return methodNotAllowed();
  }

  const ticketTransfer=url.pathname.match(/^\/api\/activity\/staff\/tickets\/([1-9]\d*)\/transfer$/);
  if(ticketTransfer){
    if(request.method!=="POST")return methodNotAllowed();
    const auth=await activityPrincipal(request,env);
    if(!auth.ok)return auth.response;
    return transferDepartmentTicket(request,env,requireDb(env),leagueId,auth.principal.userId,Number(ticketTransfer[1]));
  }
  if (url.pathname === "/api/activity/staff/inbox") {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "GET") return methodNotAllowed();

    return listStaffInbox(
      requireDb(env),
      leagueId,
      auth.principal.userId,
      url,
      env,
    );
  }

  const staffInboxAction = url.pathname.match(
    /^\/api\/activity\/staff\/inbox\/([^/]+)\/(claim|waiting|escalate|resolve)$/,
  );
  if (staffInboxAction) {
    const auth = await activityPrincipal(request, env);
    if (!auth.ok) return auth.response;
    if (request.method !== "POST") return methodNotAllowed();

    let itemId;
    try {
      itemId = decodeURIComponent(staffInboxAction[1]);
    } catch {
      return jsonError("invalid_staff_inbox_item_id", 400);
    }

    return updateStaffInboxItem(
      request,
      requireDb(env),
      leagueId,
      auth.principal.userId,
      itemId,
      staffInboxAction[2],
      env,
    );
  }

  if (url.pathname === "/api/activity/registration") {
    if (request.method === "GET") {
      return getMyRegistration(request, env, leagueId);
    }
    if (request.method === "PUT") {
      return jsonError("season_registration_review_required", 409);
    }
    if (request.method === "DELETE") {
      const auth = await activityPrincipal(request, env);
      if (!auth.ok) return auth.response;
      const db = requireDb(env);
      const season = await getActiveSeason(db, leagueId);
      if (!season) return jsonError("no_active_season",409);
      return withdrawApplication(db,leagueId,auth.principal.userId,season.seasonId,env);
    }
    return methodNotAllowed();
  }

  return jsonError("activity_route_not_found", 404);
}
