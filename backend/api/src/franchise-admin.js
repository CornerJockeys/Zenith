import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
import {validateManualRegularFixture} from "./scheduling/calendar-service.js";
import { syncFranchiseAssignmentRoles, syncRegisteredRole } from "./discord-role-sync.js";
import {
  reconcileFranchiseDiscord,
  removeFranchiseDiscordRoleFromMembers,
  syncFranchiseDiscordMember,
} from "./franchise-discord-sync.js";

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

function safeKey(value, max = 96) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized || normalized.length > max) return "";
  return /^[a-z0-9][a-z0-9._:-]*$/.test(normalized) ? normalized : "";
}

function textField(value, max, required = true) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) return "";
  if (normalized.length > max) return "";
  return normalized;
}

function preservedKey(value, max = 96) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length > max) return "";
  return /^[A-Za-z0-9._:-]+$/.test(normalized) ? normalized : "";
}

function discordRoleIdField(value) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";
  return /^\d{10,25}$/.test(normalized) ? normalized : null;
}

function publicFranchise(row) {
  return {
    franchiseKey: String(row.franchise_key),
    displayName: String(row.display_name),
    shortName: String(row.short_name ?? ""),
    status: String(row.status),
    discordRoleId: String(row.discord_role_id ?? ""),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function publicAssignment(row) {
  return {
    assignmentId: String(row.assignment_id),
    tmid: `TM${Number(row.tmid_number)}`,
    tmidNumber: Number(row.tmid_number),
    tmName: String(row.tm_name ?? ""),
    discordName: String(row.discord_name ?? ""),
    franchiseKey: String(row.franchise_key),
    position: String(row.position),
    captainSeasonId: row.captain_season_id == null ? null : String(row.captain_season_id),
    captainDivision: row.captain_division == null ? null : String(row.captain_division),
    temporary: Number(row.is_temporary) === 1,
    startsAt: Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
    status: String(row.status),
  };
}

function publicRosterMembership(row) {
  return {
    membershipId: String(row.membership_id),
    seasonId: String(row.season_id),
    franchiseKey: String(row.franchise_key),
    tmid: `TM${Number(row.tmid_number)}`,
    tmidNumber: Number(row.tmid_number),
    tmName: String(row.tm_name ?? ""),
    discordName: String(row.discord_name ?? ""),
    roleKey: String(row.role_key),
    status: String(row.status),
    joinedAt: Number(row.joined_at),
    leftAt: row.left_at == null ? null : Number(row.left_at),
  };
}

function publicMatch(row) {
  return {
    matchId: String(row.match_id),
    seasonId: String(row.season_id),
    stage: String(row.stage),
    roundKey: String(row.round_key),
    division: row.division == null ? null : String(row.division),
    homeTeamKey: String(row.home_team_key),
    awayTeamKey: String(row.away_team_key),
    status: String(row.status),
    scheduledStartAt:
      row.scheduled_start_at == null ? null : Number(row.scheduled_start_at),
  };
}

async function getFranchise(db, leagueId, franchiseKey) {
  return db
    .prepare(
      `SELECT *
       FROM franchises
       WHERE league_id = ? AND franchise_key = ?`,
    )
    .bind(leagueId, franchiseKey)
    .first();
}

async function getPlayer(db, leagueId, tmidNumber) {
  return db
    .prepare(
      `SELECT tmid_number, tm_name, discord_name
       FROM player_records
       WHERE league_id = ? AND tmid_number = ?`,
    )
    .bind(leagueId, tmidNumber)
    .first();
}

export async function getFranchiseAdminConfig(db, leagueId) {
  const [franchises, assignments, rosters, matches] = await Promise.all([
    db
      .prepare(
        `SELECT *
         FROM franchises
         WHERE league_id = ?
         ORDER BY display_name, franchise_key`,
      )
      .bind(leagueId)
      .all(),
    db
      .prepare(
        `SELECT fsa.*, p.tm_name, p.discord_name
         FROM franchise_staff_assignments fsa
         INNER JOIN player_records p
           ON p.league_id = fsa.league_id
          AND p.tmid_number = fsa.tmid_number
         WHERE fsa.league_id = ?
           AND fsa.status = 'active'
         ORDER BY fsa.franchise_key, fsa.position, fsa.starts_at`,
      )
      .bind(leagueId)
      .all(),
    db
      .prepare(
        `SELECT srm.*, p.tm_name, p.discord_name
         FROM season_roster_memberships srm
         INNER JOIN player_records p
           ON p.league_id = srm.league_id
          AND p.tmid_number = srm.tmid_number
         WHERE srm.league_id = ?
           AND srm.status = 'active'
         ORDER BY srm.season_id DESC, srm.franchise_key, srm.joined_at`,
      )
      .bind(leagueId)
      .all(),
    db
      .prepare(
        `SELECT *
         FROM matches
         WHERE league_id = ?
         ORDER BY season_id DESC, round_key, match_id
         LIMIT 250`,
      )
      .bind(leagueId)
      .all(),
  ]);

  const seasonRows=await db.prepare("SELECT season_id,name FROM seasons WHERE league_id=? AND status IN ('active','registration','planned') ORDER BY starts_at,season_id LIMIT 20").bind(leagueId).all();
  const now=Math.floor(Date.now()/1000);
  const captainScopes=[];
  for(const season of seasonRows.results??[]){
    const policy=await getSeasonCompetitionPolicy(db,leagueId,season.season_id,now);
    if(Array.isArray(policy?.policy?.divisions))captainScopes.push({seasonId:season.season_id,seasonName:season.name,divisions:policy.policy.divisions});
  }
  return jsonNoStore({
    captainScopes,
    franchises: (franchises?.results ?? []).map(publicFranchise),
    assignments: (assignments?.results ?? []).map(publicAssignment),
    rosters: (rosters?.results ?? []).map(publicRosterMembership),
    matches: (matches?.results ?? []).map(publicMatch),
  });
}

export async function upsertFranchise(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const franchiseKey = safeKey(body.value?.franchiseKey, 64);
  const displayName = textField(body.value?.displayName, 100);
  const shortName = textField(body.value?.shortName, 20, false);
  const hasDiscordRoleId = Object.prototype.hasOwnProperty.call(
    body.value ?? {},
    "discordRoleId",
  );
  const requestedDiscordRoleId = hasDiscordRoleId
    ? discordRoleIdField(body.value?.discordRoleId)
    : undefined;

  if (!franchiseKey) return jsonError("invalid_franchise_key", 400);
  if (!displayName) return jsonError("invalid_franchise_name", 400);
  if (requestedDiscordRoleId === null) {
    return jsonError("invalid_discord_role_id", 400);
  }

  const existing = await getFranchise(db, leagueId, franchiseKey);
  const discordRoleId = hasDiscordRoleId
    ? requestedDiscordRoleId || null
    : existing?.discord_role_id ?? null;

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO franchises (
        league_id, franchise_key, display_name, short_name, discord_role_id,
        status, created_by_tmid_number, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(league_id, franchise_key) DO UPDATE SET
        display_name = excluded.display_name,
        short_name = excluded.short_name,
        discord_role_id = excluded.discord_role_id,
        status = 'active',
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      franchiseKey,
      displayName,
      shortName || null,
      discordRoleId,
      actorTmidNumber,
      now,
      now,
    )
    .run();

  const previousDiscordRoleId = String(
    existing?.discord_role_id ?? "",
  ).trim();
  const nextDiscordRoleId = String(
    discordRoleId ?? "",
  ).trim();

  let roleMigration = null;
  if (
    hasDiscordRoleId &&
    requestedDiscordRoleId &&
    previousDiscordRoleId &&
    previousDiscordRoleId !== nextDiscordRoleId
  ) {
    roleMigration = await removeFranchiseDiscordRoleFromMembers(
      env,
      db,
      leagueId,
      franchiseKey,
      previousDiscordRoleId,
    );
  }

  const franchise = await getFranchise(db, leagueId, franchiseKey);
  const discordSync = await reconcileFranchiseDiscord(
    env,
    db,
    leagueId,
    franchiseKey,
  );

  return jsonNoStore({
    status: "ok",
    franchise: publicFranchise(franchise),
    roleMigration,
    discordSync,
  });
}

export async function assignFranchiseStaff(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
  franchiseKey,
) {
  const franchise = await getFranchise(db, leagueId, franchiseKey);
  if (!franchise) return jsonError("franchise_not_found", 404);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const tmidNumber = Number(body.value?.tmidNumber);
  const position = String(body.value?.position ?? "").trim().toLowerCase();
  const temporary = body.value?.temporary === true;
  const endsAt = body.value?.endsAt == null ? null : Number(body.value.endsAt);
  const reason = textField(body.value?.reason, 500, false);

  if (!Number.isSafeInteger(tmidNumber) || tmidNumber < 1) {
    return jsonError("invalid_tmid", 400);
  }
  if (!["gm", "agm", "captain"].includes(position)) {
    return jsonError("invalid_franchise_position", 400);
  }
  if (temporary && (!Number.isSafeInteger(endsAt) || endsAt <= Math.floor(Date.now() / 1000))) {
    return jsonError("temporary_assignment_end_required", 400);
  }

  const player = await getPlayer(db, leagueId, tmidNumber);
  if (!player) return jsonError("player_not_found", 404);

  const now = Math.floor(Date.now() / 1000);
  const assignmentId = crypto.randomUUID();
  const captainSeasonId=preservedKey(body.value?.captainSeasonId,96);
  const captainDivision=preservedKey(body.value?.captainDivision,80);
  if(position==="captain"){
    // Commission only after non-scheduling captain consumers have been audited.
    if(env?.ZENITH_DIVISION_CAPTAINS_ENABLED!=="true")return jsonError("division_captain_activation_disabled",409);
    if(!captainSeasonId||!captainDivision)return jsonError("captain_scope_required",400);
    const season=await db.prepare("SELECT status FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,captainSeasonId).first();
    if(!season||!["planned","registration","active"].includes(season.status))return jsonError("captain_season_unavailable",409);
    const policy=await getSeasonCompetitionPolicy(db,leagueId,captainSeasonId,now);
    if(!policy?.policy?.divisions?.includes(captainDivision))return jsonError("captain_division_unavailable",409);
  }else if(body.value?.captainSeasonId!=null||body.value?.captainDivision!=null){
    return jsonError("captain_scope_not_applicable",400);
  }

  try {
    await db
      .prepare(
        `INSERT INTO franchise_staff_assignments (
          assignment_id, league_id, tmid_number, franchise_key, position,
          is_temporary, starts_at, ends_at, status, granted_by_tmid_number,
          reason, created_at, updated_at, captain_season_id, captain_division
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        assignmentId,
        leagueId,
        tmidNumber,
        franchiseKey,
        position,
        temporary ? 1 : 0,
        now,
        temporary ? endsAt : null,
        actorTmidNumber,
        reason || null,
        now,
        now,
        captainSeasonId||null,
        captainDivision||null,
      )
      .run();
  } catch {
    return jsonError("franchise_assignment_conflict", 409);
  }

  await syncFranchiseAssignmentRoles(
    env,
    db,
    leagueId,
    assignmentId,
    true,
  );

  const row = await db
    .prepare(
      `SELECT fsa.*, p.tm_name, p.discord_name
       FROM franchise_staff_assignments fsa
       INNER JOIN player_records p
         ON p.league_id = fsa.league_id
        AND p.tmid_number = fsa.tmid_number
       WHERE fsa.assignment_id = ?`,
    )
    .bind(assignmentId)
    .first();

  return jsonNoStore(
    { status: "ok", assignment: publicAssignment(row) },
    201,
  );
}

export async function endFranchiseStaffAssignment(
  env,
  db,
  leagueId,
  actorTmidNumber,
  assignmentId,
) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE franchise_staff_assignments
       SET status = 'ended',
           ends_at = COALESCE(ends_at, ?),
           reason = COALESCE(reason, 'Ended by league admin'),
           updated_at = ?
       WHERE league_id = ?
         AND assignment_id = ?
         AND status = 'active'`,
    )
    .bind(now, now, leagueId, assignmentId)
    .run();

  if (Number(result?.meta?.changes ?? 0) === 0) {
    return jsonError("franchise_assignment_not_found", 404);
  }

  await syncFranchiseAssignmentRoles(
    env,
    db,
    leagueId,
    assignmentId,
    false,
  );

  return jsonNoStore({
    status: "ok",
    assignmentId,
    endedByTmid: `TM${actorTmidNumber}`,
  });
}

export async function assignRosterMember(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
  franchiseKey,
) {
  const franchise = await getFranchise(db, leagueId, franchiseKey);
  if (!franchise) return jsonError("franchise_not_found", 404);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const seasonId = preservedKey(body.value?.seasonId, 64);
  const tmidNumber = Number(body.value?.tmidNumber);
  const roleKey = safeKey(body.value?.roleKey ?? "player", 64);
  const reason = textField(body.value?.reason, 500, false);

  if (!seasonId) return jsonError("invalid_season_id", 400);
  if (!Number.isSafeInteger(tmidNumber) || tmidNumber < 1) {
    return jsonError("invalid_tmid", 400);
  }
  if (!roleKey) return jsonError("invalid_roster_role", 400);

  const [season, player] = await Promise.all([
    db
      .prepare(
        `SELECT season_id
         FROM seasons
         WHERE league_id = ? AND season_id = ?`,
      )
      .bind(leagueId, seasonId)
      .first(),
    db
      .prepare(
        `SELECT tmid_number, tm_name, discord_name, membership_status
         FROM player_records
         WHERE league_id = ? AND tmid_number = ?`,
      )
      .bind(leagueId, tmidNumber)
      .first(),
  ]);

  if (!season) return jsonError("season_not_found", 404);
  if((await getSeasonCompetitionPolicy(db,leagueId,seasonId,Math.floor(Date.now()/1000)))?.policy?.rosterManagement?.transactions)return jsonError("managed_roster_transaction_required",409);
  if (!player) return jsonError("player_not_found", 404);
  if (String(player.membership_status) !== "active") {
    // A seasonal approval should activate both records. Surface inconsistencies
    // for staff review without reactivating a removed or banned member.
    const registration = await db.prepare(
      `SELECT status FROM season_registrations
       WHERE league_id=? AND season_id=? AND tmid_number=?`,
    ).bind(leagueId, seasonId, tmidNumber).first();
    if (String(player.membership_status) === "inactive") {
      return jsonError(registration?.status === "active"
        ? "membership_reconciliation_required" : "season_registration_required", 409);
    }
    return jsonError("active_membership_required", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  const membershipId = crypto.randomUUID();

  try {
    await db
      .prepare(
        `INSERT INTO season_roster_memberships (
          membership_id, league_id, season_id, franchise_key, tmid_number,
          role_key, status, joined_at, assigned_by_tmid_number,
          reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`,
      )
      .bind(
        membershipId,
        leagueId,
        seasonId,
        franchiseKey,
        tmidNumber,
        roleKey,
        now,
        actorTmidNumber,
        reason || null,
        now,
        now,
      )
      .run();
  } catch {
    return jsonError("roster_assignment_conflict", 409);
  }

  const row = await db
    .prepare(
      `SELECT srm.*, p.tm_name, p.discord_name
       FROM season_roster_memberships srm
       INNER JOIN player_records p
         ON p.league_id = srm.league_id
        AND p.tmid_number = srm.tmid_number
       WHERE srm.membership_id = ?`,
    )
    .bind(membershipId)
    .first();

  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at, actor_tmid_number,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, 'roster.member.assigned', ?, ?, 'activity', ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      now,
      actorTmidNumber,
      JSON.stringify({
        seasonId,
        franchiseKey,
        tmid: `TM${tmidNumber}`,
        roleKey,
      }),
      JSON.stringify({ membershipId }),
      now,
    )
    .run();

  const discordSync = await syncFranchiseDiscordMember(
    env,
    db,
    leagueId,
    tmidNumber,
  );

  let registeredRoleSync;
  try { registeredRoleSync=await syncRegisteredRole(env,db,leagueId,tmidNumber); }
  catch { registeredRoleSync={failed:true,error:"registered_role_sync_unavailable"}; }
  return jsonNoStore(
    {
      status: "ok",
      membership: publicRosterMembership(row),
      discordSync,
      registeredRoleSync,
    },
    201,
  );
}

export async function endRosterMembership(
  env,
  db,
  leagueId,
  actorTmidNumber,
  membershipId,
) {
  const existing = await db
    .prepare(
      `SELECT *
       FROM season_roster_memberships
       WHERE league_id = ?
         AND membership_id = ?
         AND status = 'active'`,
    )
    .bind(leagueId, membershipId)
    .first();

  if (!existing) return jsonError("roster_membership_not_found", 404);
  if((await getSeasonCompetitionPolicy(db,leagueId,existing.season_id,Math.floor(Date.now()/1000)))?.policy?.rosterManagement?.transactions||await db.prepare("SELECT 1 AS ok FROM competition_roster_displacements WHERE league_id=? AND (displaced_membership_id=? OR replacement_membership_id=?) LIMIT 1").bind(leagueId,membershipId,membershipId).first()||await db.prepare("SELECT 1 AS ok FROM (SELECT league_id,membership_id FROM competition_substitute_transactions UNION ALL SELECT league_id,membership_id FROM competition_substitute_amendments UNION ALL SELECT league_id,promoted_membership_id AS membership_id FROM competition_substitute_amendments) WHERE league_id=? AND membership_id=? LIMIT 1").bind(leagueId,membershipId).first())return jsonError("managed_roster_transaction_required",409);

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE season_roster_memberships
       SET status = 'ended',
           left_at = ?,
           updated_at = ?
       WHERE league_id = ?
         AND membership_id = ?
         AND status = 'active'`,
    )
    .bind(now, now, leagueId, membershipId)
    .run();

  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at, actor_tmid_number,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, 'roster.member.ended', ?, ?, 'activity', ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      now,
      actorTmidNumber,
      JSON.stringify({
        membershipId,
        seasonId: String(existing.season_id),
        franchiseKey: String(existing.franchise_key),
        tmid: `TM${Number(existing.tmid_number)}`,
      }),
      JSON.stringify({ status: "ended" }),
      now,
    )
    .run();

  const discordSync = await syncFranchiseDiscordMember(
    env,
    db,
    leagueId,
    Number(existing.tmid_number),
  );

  let registeredRoleSync;
  try { registeredRoleSync=await syncRegisteredRole(env,db,leagueId,Number(existing.tmid_number)); }
  catch { registeredRoleSync={failed:true,error:"registered_role_sync_unavailable"}; }
  return jsonNoStore({
    status: "ok",
    membershipId,
    discordSync,
    registeredRoleSync,
  });
}

export async function createMatch(
  request,
  db,
  leagueId,
  actorTmidNumber,
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const seasonId = preservedKey(body.value?.seasonId, 64);
  const stage = safeKey(body.value?.stage ?? "regular", 64);
  const roundKey = textField(body.value?.roundKey, 80);
  const division = textField(body.value?.division, 80, false);
  const homeTeamKey = safeKey(body.value?.homeTeamKey, 64);
  const awayTeamKey = safeKey(body.value?.awayTeamKey, 64);
  const requestedMatchId = body.value?.matchId == null
    ? ""
    : safeKey(body.value.matchId, 120);

  if (!seasonId) return jsonError("invalid_season_id", 400);
  if (!stage) return jsonError("invalid_match_stage", 400);
  if (!roundKey) return jsonError("invalid_round_key", 400);
  if (!homeTeamKey || !awayTeamKey || homeTeamKey === awayTeamKey) {
    return jsonError("invalid_match_teams", 400);
  }

  const [season, home, away] = await Promise.all([
    db
      .prepare(
        `SELECT season_id FROM seasons
         WHERE league_id = ? AND season_id = ?`,
      )
      .bind(leagueId, seasonId)
      .first(),
    getFranchise(db, leagueId, homeTeamKey),
    getFranchise(db, leagueId, awayTeamKey),
  ]);

  if (!season) return jsonError("season_not_found", 404);
  if (!home || !away) return jsonError("franchise_not_found", 404);

  if(stage==="regular"){
    try{
      await validateManualRegularFixture(db,leagueId,{seasonId,roundKey,division,homeTeamKey,awayTeamKey});
    }catch(error){
      if(["manual_fixture_outside_calendar","manual_fixture_team_not_competing","published_fixture_scope"].includes(error.message))return jsonError(error.message,409);
      return jsonError("calendar_unavailable",503);
    }
  }

  const matchId = requestedMatchId || crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  try {
    await db
      .prepare(
        `INSERT INTO matches (
          league_id, match_id, season_id, stage, round_key, division,
          home_team_key, away_team_key, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unscheduled', ?, ?)`,
      )
      .bind(
        leagueId,
        matchId,
        seasonId,
        stage,
        roundKey,
        division || null,
        homeTeamKey,
        awayTeamKey,
        now,
        now,
      )
      .run();
  } catch {
    return jsonError("match_create_conflict", 409);
  }

  const row = await db
    .prepare(
      `SELECT * FROM matches
       WHERE league_id = ? AND match_id = ?`,
    )
    .bind(leagueId, matchId)
    .first();

  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at, actor_tmid_number,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, 'admin.match.created', ?, ?, 'activity', ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      now,
      actorTmidNumber,
      JSON.stringify({
        seasonId,
        stage,
        roundKey,
        division: division || null,
        homeTeamKey,
        awayTeamKey,
      }),
      JSON.stringify({ matchId }),
      now,
    )
    .run();

  return jsonNoStore(
    { status: "ok", match: publicMatch(row) },
    201,
  );
}
