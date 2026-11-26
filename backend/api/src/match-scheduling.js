import {
  actingFranchisesForMatch,
  canActForFranchise,
  canForceMatchTime,
  canProposeMatchTime,
  getSchedulingAccess,
} from "./franchise-access.js";
import {
  notifyScheduleCommitted,
  notifyScheduleOverride,
  notifyScheduleProposal,
  notifyScheduleRejected,
} from "./match-discord.js";

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
}

async function readJsonBody(request) {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

async function appendAudit(
  db,
  {
    leagueId,
    eventType,
    actorDiscordUserId = null,
    actorTmidNumber = null,
    request = null,
    result = null,
  },
) {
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

async function getMatch(db, leagueId, matchId) {
  return db
    .prepare(
      `SELECT *
       FROM matches
       WHERE league_id = ? AND match_id = ?`,
    )
    .bind(leagueId, matchId)
    .first();
}

async function matchHasRecordedOutcome(db, leagueId, matchId) {
  const row = await db.prepare(
    "SELECT 1 AS found FROM match_outcome_events WHERE league_id=? AND match_id=?"
  ).bind(leagueId, matchId).first();
  return Boolean(row);
}

async function getProposal(db, leagueId, proposalId) {
  return db
    .prepare(
      `SELECT p.*, m.home_team_key, m.away_team_key, m.status AS match_status,
              m.scheduled_start_at
       FROM match_schedule_proposals p
       INNER JOIN matches m
         ON m.league_id = p.league_id AND m.match_id = p.match_id
       WHERE p.league_id = ? AND p.proposal_id = ?`,
    )
    .bind(leagueId, proposalId)
    .first();
}

function publicMatch(row) {
  return {
    matchId: String(row.match_id),
    seasonId: String(row.season_id),
    stage: String(row.stage),
    roundKey: String(row.round_key),
    originalCompetitiveWeek: String(row.round_key),
    fixturePublicationId: row.fixture_publication_id ?? null,
    division: row.division == null ? null : String(row.division),
    homeTeamKey: String(row.home_team_key),
    awayTeamKey: String(row.away_team_key),
    status: String(row.status),
    scheduledStartAt:
      row.scheduled_start_at == null ? null : Number(row.scheduled_start_at),
    scheduledByTmidNumber:
      row.scheduled_by_tmid_number == null
        ? null
        : Number(row.scheduled_by_tmid_number),
    scheduleVersion: Number(row.schedule_version ?? 0),
  };
}

function publicProposal(row, acknowledgements = []) {
  return {
    proposalId: String(row.proposal_id),
    matchId: String(row.match_id),
    proposedStartAt: Number(row.proposed_start_at),
    proposedByTmidNumber: Number(row.proposed_by_tmid_number),
    proposerTeamKey: String(row.proposer_team_key),
    status: String(row.status),
    createdAt: Number(row.created_at),
    baseScheduleVersion: Number(row.base_schedule_version ?? 0),
    resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at),
    resolutionNote:
      row.resolution_note == null ? null : String(row.resolution_note),
    acknowledgements,
  };
}

async function getAcknowledgements(db, proposalIds) {
  if (proposalIds.length === 0) return new Map();

  const rows=[];
  // D1 supports at most 100 SQL bindings per statement.
  for(let offset=0;offset<proposalIds.length;offset+=80){
    const chunk=proposalIds.slice(offset,offset+80);
    const placeholders=chunk.map(()=>"?").join(", ");
    const result=await db.prepare(
      `SELECT proposal_id, team_key, tmid_number, response, responded_at
       FROM match_schedule_acknowledgements
       WHERE proposal_id IN (${placeholders}) ORDER BY responded_at`
    ).bind(...chunk).all();
    rows.push(...(result?.results??[]));
  }

  const byProposal = new Map();
  for (const row of rows) {
    const key = String(row.proposal_id);
    const list = byProposal.get(key) ?? [];
    list.push({
      teamKey: String(row.team_key),
      tmidNumber: Number(row.tmid_number),
      response: String(row.response),
      respondedAt: Number(row.responded_at),
    });
    byProposal.set(key, list);
  }
  return byProposal;
}

export async function listMatchesForActor(
  db,
  leagueId,
  actorDiscordUserId,
  url,
) {
  const seasonId = String(url.searchParams.get("season") ?? "").trim();
  const access = await getSchedulingAccess(db, leagueId, actorDiscordUserId);

  let query = `SELECT * FROM matches WHERE league_id = ?`;
  const bindings = [leagueId];
  if (seasonId) {
    query += " AND season_id = ?";
    bindings.push(seasonId);
  }
  query += " ORDER BY season_id, round_key, match_id";

  const matchesResult = await db.prepare(query).bind(...bindings).all();
  const matches = matchesResult?.results ?? [];

  let proposalRows=[];
  if(matches.length>0){
    const filter=seasonId?" AND m.season_id = ?":"";
    const proposals=await db.prepare(
      `SELECT p.* FROM match_schedule_proposals p JOIN matches m
       ON p.league_id=m.league_id AND p.match_id=m.match_id
       WHERE p.league_id=? AND p.status IN ('open','accepted','rejected')${filter}
       ORDER BY p.created_at DESC`
    ).bind(...(seasonId?[leagueId,seasonId]:[leagueId])).all();
    proposalRows=proposals?.results??[];
  }

  const acknowledgementMap = await getAcknowledgements(
    db,
    proposalRows.map((row) => String(row.proposal_id)),
  );

  const proposalsByMatch = new Map();
  for (const row of proposalRows) {
    const matchId = String(row.match_id);
    const list = proposalsByMatch.get(matchId) ?? [];
    const proposalId = String(row.proposal_id);
    list.push(publicProposal(row, acknowledgementMap.get(proposalId) ?? []));
    proposalsByMatch.set(matchId, list);
  }

  return jsonNoStore({
    matches: matches.map((row) => ({
      ...publicMatch(row),
      proposals: proposalsByMatch.get(String(row.match_id)) ?? [],
      access: {
        canPropose: canProposeMatchTime(access, row),
        canForce: canForceMatchTime(access),
        actingFranchises: actingFranchisesForMatch(access, row),
      },
    })),
  });
}

function resolveProposerTeam(access, match, requestedTeamKey) {
  const home = String(match.home_team_key);
  const away = String(match.away_team_key);
  const requested = String(requestedTeamKey ?? "").trim();

  if (requested) {
    if (requested !== home && requested !== away && requested !== "league") {
      return { ok: false, error: "invalid_proposer_team" };
    }
    if (requested === "league") {
      return access.ops || access.isAdmin
        ? { ok: true, teamKey: "league" }
        : { ok: false, error: "forbidden" };
    }
    return canActForFranchise(access, requested) || access.ops || access.isAdmin
      ? { ok: true, teamKey: requested }
      : { ok: false, error: "forbidden" };
  }

  const acting = actingFranchisesForMatch(access, match);
  if (acting.length === 1) return { ok: true, teamKey: acting[0] };
  if (acting.length > 1) return { ok: false, error: "proposer_team_required" };
  if (access.ops || access.isAdmin) return { ok: true, teamKey: "league" };
  return { ok: false, error: "forbidden" };
}

export async function createScheduleProposal(
  request,
  env,
  db,
  leagueId,
  actorDiscordUserId,
  matchId,
) {
  const match = await getMatch(db, leagueId, matchId);
  if (!match) return jsonError("match_not_found", 404);
  if (await matchHasRecordedOutcome(db, leagueId, matchId)) return jsonError("match_already_resolved", 409);
  if (["played", "cancelled"].includes(String(match.status))) {
    return jsonError("match_not_schedulable", 409);
  }

  const access = await getSchedulingAccess(db, leagueId, actorDiscordUserId);
  if (!access.actorTmidNumber) return jsonError("zenith_identity_required", 403);
  if (!canProposeMatchTime(access, match)) return jsonError("forbidden", 403);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const proposedStartAt = Number(parsed.value?.proposedStartAt);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(proposedStartAt) || proposedStartAt <= now) {
    return jsonError("proposed_time_must_be_future", 400);
  }

  const proposer = resolveProposerTeam(
    access,
    match,
    parsed.value?.proposerTeamKey,
  );
  if (!proposer.ok) return jsonError(proposer.error, proposer.error === "forbidden" ? 403 : 400);

  const proposalId = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO match_schedule_proposals (
          proposal_id, league_id, match_id, proposed_start_at,
          proposed_by_tmid_number, proposer_team_key, base_schedule_version,
          status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .bind(
        proposalId,
        leagueId,
        matchId,
        proposedStartAt,
        access.actorTmidNumber,
        proposer.teamKey,
        Number(match.schedule_version ?? 0),
        now,
      ),
    db
      .prepare(
        `UPDATE matches
         SET status = CASE
           WHEN status = 'unscheduled' THEN 'proposal_open'
           ELSE status
         END,
         updated_at = ?
         WHERE league_id = ? AND match_id = ?`,
      )
      .bind(now, leagueId, matchId),
  ]);

  const proposal = await getProposal(db, leagueId, proposalId);

  await appendAudit(db, {
    leagueId,
    eventType: "match.schedule.proposed",
    actorDiscordUserId,
    actorTmidNumber: access.actorTmidNumber,
    request: {
      matchId,
      proposedStartAt,
      proposerTeamKey: proposer.teamKey,
    },
    result: { proposalId },
  });

  await notifyScheduleProposal(
    env,
    db,
    leagueId,
    {
      matchId,
      proposalId,
      proposedStartAt,
      proposerTeamKey: proposer.teamKey,
      proposedByTmidNumber: access.actorTmidNumber,
    },
  );

  return jsonNoStore(
    { status: "ok", proposal: publicProposal(proposal, []) },
    201,
  );
}

function resolveResponseTeam(access, proposal, requestedTeamKey) {
  const home = String(proposal.home_team_key);
  const away = String(proposal.away_team_key);
  const requested = String(requestedTeamKey ?? "").trim();

  if (requested) {
    if (requested !== home && requested !== away) {
      return { ok: false, error: "invalid_team_key" };
    }
    return canActForFranchise(access, requested) || access.ops || access.isAdmin
      ? { ok: true, teamKey: requested }
      : { ok: false, error: "forbidden" };
  }

  const acting = [home, away].filter((team) => canActForFranchise(access, team));
  if (acting.length === 1) return { ok: true, teamKey: acting[0] };
  if (acting.length > 1 || access.ops || access.isAdmin) {
    return { ok: false, error: "team_key_required" };
  }
  return { ok: false, error: "forbidden" };
}

export async function respondToScheduleProposal(
  request,
  env,
  db,
  leagueId,
  actorDiscordUserId,
  proposalId,
) {
  const proposal = await getProposal(db, leagueId, proposalId);
  if (!proposal) return jsonError("schedule_proposal_not_found", 404);
  if (await matchHasRecordedOutcome(db, leagueId, proposal.match_id)) return jsonError("match_already_resolved", 409);
  if (proposal.status !== "open") {
    return jsonError("schedule_proposal_not_open", 409);
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const response = String(parsed.value?.response ?? "").trim().toLowerCase();
  if (!["accepted", "rejected"].includes(response)) {
    return jsonError("invalid_schedule_response", 400);
  }

  const access = await getSchedulingAccess(db, leagueId, actorDiscordUserId);
  if (!access.actorTmidNumber) return jsonError("zenith_identity_required", 403);
  const team = resolveResponseTeam(access, proposal, parsed.value?.teamKey);
  if (!team.ok) return jsonError(team.error, team.error === "forbidden" ? 403 : 400);

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO match_schedule_acknowledgements (
        league_id, proposal_id, team_key, tmid_number, response, responded_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(proposal_id, team_key) DO UPDATE SET
        league_id = excluded.league_id,
        tmid_number = excluded.tmid_number,
        response = excluded.response,
        responded_at = excluded.responded_at`,
    )
    .bind(
      leagueId,
      proposalId,
      team.teamKey,
      access.actorTmidNumber,
      response,
      now,
    )
    .run();

  if (response === "rejected") {
    await db.batch([
      db
        .prepare(
          `UPDATE match_schedule_proposals
           SET status = 'rejected',
               resolved_at = ?,
               resolved_by_tmid_number = ?,
               resolution_note = 'Rejected by franchise staff'
           WHERE proposal_id = ? AND status = 'open'`,
        )
        .bind(now, access.actorTmidNumber, proposalId),
      db
        .prepare(
          `UPDATE matches
           SET status = CASE
             WHEN scheduled_start_at IS NULL THEN 'unscheduled'
             ELSE 'scheduled'
           END,
           updated_at = ?
           WHERE league_id = ? AND match_id = ?`,
        )
        .bind(now, leagueId, proposal.match_id),
    ]);

    await appendAudit(db, {
      leagueId,
      eventType: "match.schedule.rejected",
      actorDiscordUserId,
      actorTmidNumber: access.actorTmidNumber,
      request: { proposalId, teamKey: team.teamKey },
      result: { status: "rejected" },
    });

    await notifyScheduleRejected(
      env,
      db,
      leagueId,
      {
        matchId: String(proposal.match_id),
        proposalId,
        proposedStartAt: Number(proposal.proposed_start_at),
        rejectedByTmidNumber: access.actorTmidNumber,
      },
    );

    const rejected = await getProposal(db, leagueId, proposalId);
    const acknowledgements = await getAcknowledgements(db, [proposalId]);
    return jsonNoStore({
      status: "ok",
      committed: false,
      proposal: publicProposal(
        rejected,
        acknowledgements.get(proposalId) ?? [],
      ),
    });
  }

  const acknowledgements = await getAcknowledgements(db, [proposalId]);
  const acceptedTeams = new Set(
    (acknowledgements.get(proposalId) ?? [])
      .filter((ack) => ack.response === "accepted")
      .map((ack) => ack.teamKey),
  );

  const bothAccepted =
    acceptedTeams.has(String(proposal.home_team_key)) &&
    acceptedTeams.has(String(proposal.away_team_key));

  if (!bothAccepted) {
    await appendAudit(db, {
      leagueId,
      eventType: "match.schedule.accepted_by_team",
      actorDiscordUserId,
      actorTmidNumber: access.actorTmidNumber,
      request: { proposalId, teamKey: team.teamKey },
      result: { committed: false },
    });

    const current = await getProposal(db, leagueId, proposalId);
    return jsonNoStore({
      status: "ok",
      committed: false,
      proposal: publicProposal(
        current,
        acknowledgements.get(proposalId) ?? [],
      ),
    });
  }

  const commitResults = await db.batch([
    db
      .prepare(
        `UPDATE matches
         SET status = 'scheduled',
             scheduled_start_at = ?,
             scheduled_by_tmid_number = ?,
             schedule_version = schedule_version + 1,
             schedule_commit_token = ?,
             updated_at = ?
         WHERE league_id = ?
           AND match_id = ?
           AND schedule_version = ?`,
      )
      .bind(
        proposal.proposed_start_at,
        access.actorTmidNumber,
        proposalId,
        now,
        leagueId,
        proposal.match_id,
        Number(proposal.base_schedule_version ?? 0),
      ),
    db
      .prepare(
        `UPDATE match_schedule_proposals
         SET status = 'accepted',
             resolved_at = ?,
             resolved_by_tmid_number = ?,
             resolution_note = 'Accepted by both franchises'
         WHERE proposal_id = ?
           AND status = 'open'
           AND EXISTS (
             SELECT 1
             FROM matches
             WHERE league_id = ?
               AND match_id = ?
               AND schedule_commit_token = ?
           )`,
      )
      .bind(
        now,
        access.actorTmidNumber,
        proposalId,
        leagueId,
        proposal.match_id,
        proposalId,
      ),
    db
      .prepare(
        `UPDATE match_schedule_proposals
         SET status = 'superseded',
             resolved_at = ?,
             resolved_by_tmid_number = ?,
             resolution_note = 'Another proposed time was accepted'
         WHERE league_id = ?
           AND match_id = ?
           AND proposal_id <> ?
           AND status = 'open'
           AND EXISTS (
             SELECT 1
             FROM matches
             WHERE league_id = ?
               AND match_id = ?
               AND schedule_commit_token = ?
           )`,
      )
      .bind(
        now,
        access.actorTmidNumber,
        leagueId,
        proposal.match_id,
        proposalId,
        leagueId,
        proposal.match_id,
        proposalId,
      ),
  ]);

  if (Number(commitResults?.[0]?.meta?.changes ?? 0) === 0) {
    await db
      .prepare(
        `UPDATE match_schedule_proposals
         SET status = 'superseded',
             resolved_at = ?,
             resolved_by_tmid_number = ?,
             resolution_note = 'Match scheduling state changed before this proposal committed'
         WHERE proposal_id = ? AND status = 'open'`,
      )
      .bind(now, access.actorTmidNumber, proposalId)
      .run();

    return jsonError("schedule_proposal_stale", 409);
  }

  await appendAudit(db, {
    leagueId,
    eventType: "match.schedule.committed",
    actorDiscordUserId,
    actorTmidNumber: access.actorTmidNumber,
    request: { proposalId },
    result: {
      matchId: String(proposal.match_id),
      scheduledStartAt: Number(proposal.proposed_start_at),
    },
  });

  await notifyScheduleCommitted(
    env,
    db,
    leagueId,
    {
      matchId: String(proposal.match_id),
      proposalId,
      scheduledStartAt: Number(proposal.proposed_start_at),
      acceptedByTmidNumbers:
        (acknowledgements.get(proposalId) ?? [])
          .filter((ack) => ack.response === "accepted")
          .map((ack) => ack.tmidNumber),
    },
  );

  const committedProposal = await getProposal(db, leagueId, proposalId);
  const match = await getMatch(db, leagueId, String(proposal.match_id));
  return jsonNoStore({
    status: "ok",
    committed: true,
    proposal: publicProposal(
      committedProposal,
      acknowledgements.get(proposalId) ?? [],
    ),
    match: publicMatch(match),
  });
}

export async function forceScheduleMatch(
  request,
  env,
  db,
  leagueId,
  actorDiscordUserId,
  matchId,
) {
  const match = await getMatch(db, leagueId, matchId);
  if (!match) return jsonError("match_not_found", 404);
  if (await matchHasRecordedOutcome(db, leagueId, matchId)) return jsonError("match_already_resolved", 409);

  const access = await getSchedulingAccess(db, leagueId, actorDiscordUserId);
  if (!access.actorTmidNumber) return jsonError("zenith_identity_required", 403);
  if (!canForceMatchTime(access)) return jsonError("forbidden", 403);

  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const scheduledStartAt = Number(parsed.value?.scheduledStartAt);
  const reason = String(parsed.value?.reason ?? "").trim();

  if (!Number.isSafeInteger(scheduledStartAt)) {
    return jsonError("invalid_scheduled_time", 400);
  }
  if (!reason || reason.length > 500) {
    return jsonError("override_reason_required", 400);
  }

  const now = Math.floor(Date.now() / 1000);
  const overrideToken = `override:${crypto.randomUUID()}`;
  await db.batch([
    db
      .prepare(
        `UPDATE matches
         SET status = 'scheduled',
             scheduled_start_at = ?,
             scheduled_by_tmid_number = ?,
             schedule_version = schedule_version + 1,
             schedule_commit_token = ?,
             updated_at = ?
         WHERE league_id = ? AND match_id = ?`,
      )
      .bind(
        scheduledStartAt,
        access.actorTmidNumber,
        overrideToken,
        now,
        leagueId,
        matchId,
      ),
    db
      .prepare(
        `UPDATE match_schedule_proposals
         SET status = 'superseded',
             resolved_at = ?,
             resolved_by_tmid_number = ?,
             resolution_note = 'Superseded by staff scheduling override'
         WHERE league_id = ? AND match_id = ? AND status = 'open'`,
      )
      .bind(now, access.actorTmidNumber, leagueId, matchId),
  ]);

  const updated = await getMatch(db, leagueId, matchId);
  await appendAudit(db, {
    leagueId,
    eventType: "match.schedule.overridden",
    actorDiscordUserId,
    actorTmidNumber: access.actorTmidNumber,
    request: { matchId, scheduledStartAt, reason },
    result: publicMatch(updated),
  });

  await notifyScheduleOverride(
    env,
    db,
    leagueId,
    {
      matchId,
      scheduledStartAt,
      actorTmidNumber: access.actorTmidNumber,
      reason,
    },
  );

  return jsonNoStore({ status: "ok", match: publicMatch(updated) });
}
