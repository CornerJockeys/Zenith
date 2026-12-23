import {availabilityEnabled,readFixtureAvailability,overlapReference,availabilityRevisionGuard,currentTeamAuthoritySql} from "./scheduling/team-availability.js";
import {getMatchSchedulingWindow,loadSchedulingWindows,schedulingWindow,withinSchedulingWindow,normalizePostponement} from "./scheduling/windows.js";
import {
  canForceMatchTime,
  canProposeMatchTime,
  canActForFranchise,
  actingFranchisesForMatch,
  getSchedulingAccess,
} from "./franchise-access.js";
import {readScheduleClearanceWarnings} from "./schedule-clearance.js";
import {queueScheduleNotice} from "./scheduling/notification-outbox.js";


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

function guardedAudit(db,{leagueId,eventType,actorDiscordUserId,actorTmidNumber,request,result,now,guard,args}){
 return db.prepare(`INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_discord_user_id,actor_tmid_number,source,request_json,result_json,created_at) SELECT ?,?,?,?,?,?,'activity',?,?,? WHERE ${guard}`).bind(crypto.randomUUID(),leagueId,eventType,now,actorDiscordUserId,actorTmidNumber,JSON.stringify(request),JSON.stringify(result),now,...args);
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
              m.scheduled_start_at, m.season_id, m.division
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
    ...(row.availability_calendar_revision!=null?{availability:{calendarRevision:Number(row.availability_calendar_revision),scheduleVersion:Number(row.base_schedule_version),homeRevision:Number(row.availability_home_revision),awayRevision:Number(row.availability_away_revision)}}:{}),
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
      `SELECT proposal_id, team_key, tmid_number, response, responded_at, authority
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
      authority: row.authority ?? "legacy",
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

  let query = `SELECT m.*,o.outcome_type FROM matches m LEFT JOIN match_outcome_events o ON o.league_id=m.league_id AND o.match_id=m.match_id WHERE m.league_id = ?`;
  const bindings = [leagueId];
  if (seasonId) {
    query += " AND m.season_id = ?";
    bindings.push(seasonId);
  }
  query += " ORDER BY m.season_id, m.round_key, m.match_id";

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

  const windows=await loadSchedulingWindows(db,leagueId,seasonId||null);
  const proposalsByMatch = new Map();
  for (const row of proposalRows) {
    const matchId = String(row.match_id);
    const list = proposalsByMatch.get(matchId) ?? [];
    const proposalId = String(row.proposal_id);
    list.push(publicProposal(row, acknowledgementMap.get(proposalId) ?? []));
    proposalsByMatch.set(matchId, list);
  }

  // Limit advisory evaluations to three distinct near-term fixture times;
  // remaining fixtures explicitly report unchecked rather than cleared.
  const warnings=new Map();
  const eligible=matches.filter(row=>!row.outcome_type&&!["played","cancelled"].includes(row.status)&&row.division&&!["2v2","3v3"].includes(row.division.toLowerCase())&&(access.isAdmin||access.ops||actualTeams(access,row).length));
  const candidates=eligible.flatMap(row=>[
   ...(row.scheduled_start_at!=null?[{row,at:row.scheduled_start_at,id:"match:"+row.match_id}]:[]),
   ...(proposalsByMatch.get(String(row.match_id))??[]).filter(p=>p.status==="open").map(p=>({row,at:p.proposedStartAt,id:"proposal:"+p.proposalId}))
  ]).sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
  for(const x of candidates.filter(x=>x.at>=Math.floor(Date.now()/1000)).slice(0,3)){
   const teams=access.isAdmin||access.ops?[x.row.home_team_key,x.row.away_team_key]:actualTeams(access,x.row);
   warnings.set(x.id,await readScheduleClearanceWarnings(db,leagueId,x.row,x.at,teams));
  }
  return jsonNoStore({
    matches: matches.map((row) => ({
      ...publicMatch(row),
      schedulingWindow:schedulingWindow(row,windows.calendars.get(row.season_id),windows.postponements.get(row.match_id)),
      clearanceWarnings:warnings.get("match:"+row.match_id)??null,
      proposals: (proposalsByMatch.get(String(row.match_id))??[]).map(p=>({...p,clearanceWarnings:warnings.get("proposal:"+p.proposalId)??null})),
      access: {
        canPropose: !row.outcome_type&&!["played","cancelled"].includes(row.status)&&canProposeMatchTime(access, row),
        canForce: !row.outcome_type&&!["played","cancelled"].includes(row.status)&&canForceMatchTime(access),
        actingFranchises: actualTeams(access, row),
        responseTeams: access.isAdmin?[row.home_team_key,row.away_team_key]:actualTeams(access,row),
        administratorAssistance: access.isAdmin,
        actorTmidNumber: access.actorTmidNumber,
      },
    })),
  });
}

// League staff may propose as the league or use the explicit override path.
// Administrators may assist either side; the same TMID cannot vote for both.
function ownsTeam(access,key,match){return canActForFranchise(access,key,match);}
function actualTeams(access,match){return actingFranchisesForMatch(access,match);}
const schedulableSql="matches.status IN ('unscheduled','proposal_open','scheduled') AND NOT EXISTS (SELECT 1 FROM match_outcome_events o WHERE o.league_id=matches.league_id AND o.match_id=matches.match_id) AND NOT EXISTS (SELECT 1 FROM match_ncp_cases n WHERE n.league_id=matches.league_id AND n.match_id=matches.match_id AND n.status='pending' AND n.schedule_version=matches.schedule_version) AND (SELECT COUNT(*) FROM match_play_confirmations c WHERE c.league_id=matches.league_id AND c.match_id=matches.match_id AND c.schedule_version=matches.schedule_version AND c.response='played' AND c.team_key IN(matches.home_team_key,matches.away_team_key))<2";
const calendarGuard="COALESCE((SELECT MAX(revision) FROM season_calendar_revisions c WHERE c.league_id=matches.league_id AND c.season_id=matches.season_id),0)=?";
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
    return ownsTeam(access, requested, match)
      ? { ok: true, teamKey: requested }
      : { ok: false, error: "forbidden" };
  }

  const acting = actualTeams(access, match);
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

  const window=await getMatchSchedulingWindow(db,leagueId,match,now);
  if(!withinSchedulingWindow(window,proposedStartAt))return jsonError("outside_competitive_window",409);
  const proposer = resolveProposerTeam(
    access,
    match,
    parsed.value?.proposerTeamKey,
  );
  if (!proposer.ok) return jsonError(proposer.error, proposer.error === "forbidden" ? 403 : 400);

  let linked=null;
  if(availabilityEnabled(env)&&proposer.teamKey!=="league"){
    try{
      const state=await readFixtureAvailability(db,leagueId,match,window,now);
      linked=overlapReference(state,proposedStartAt,parsed.value?.availability);
    }catch(e){if(!e.status)throw e;return jsonError(e.message,e.status);}
  }
  const linkColumns=linked?",availability_calendar_revision,availability_home_revision,availability_away_revision":"";
  const linkValues=linked?",?,?,?":"";
  const linkArgs=linked?[linked.calendarRevision,linked.homeRevision,linked.awayRevision]:[];
  const linkGuard=linked?" AND "+availabilityRevisionGuard("?","?","?")+" AND "+currentTeamAuthoritySql("?","?"):"";
  const linkGuardArgs=linked?[linked.calendarRevision,linked.homeRevision,linked.calendarRevision,linked.awayRevision,access.actorTmidNumber,proposer.teamKey,now,now]:[];
  const proposalId = crypto.randomUUID();
  const created=await db.batch([
    db
      .prepare(
        `INSERT ${linked?"OR IGNORE ":""}INTO match_schedule_proposals (
          proposal_id, league_id, match_id, proposed_start_at,
          proposed_by_tmid_number, proposer_team_key, base_schedule_version,
          status, created_at${linkColumns}
        ) SELECT ?, ?, ?, ?, ?, ?, ?, 'open', ?${linkValues} FROM matches WHERE league_id=? AND match_id=? AND schedule_version=? AND ${schedulableSql} AND ${calendarGuard}${linkGuard}`,
      )
      .bind(
        proposalId,
        leagueId,
        matchId,
        proposedStartAt,
        access.actorTmidNumber,
        proposer.teamKey,
        Number(match.schedule_version ?? 0),
        now,...linkArgs, leagueId, matchId, Number(match.schedule_version ?? 0),window.calendarRevision,...linkGuardArgs,
      ),
    db
      .prepare(
        `UPDATE matches
         SET status = CASE
           WHEN status = 'unscheduled' THEN 'proposal_open'
           ELSE status
         END,
         updated_at = ?
         WHERE league_id = ? AND match_id = ? AND EXISTS(SELECT 1 FROM match_schedule_proposals WHERE proposal_id=?)`,
      )
      .bind(now, leagueId, matchId,proposalId),
    guardedAudit(db,{leagueId,eventType:"match.schedule.proposed",actorDiscordUserId,actorTmidNumber:access.actorTmidNumber,request:{matchId,proposedStartAt,proposerTeamKey:proposer.teamKey},result:{proposalId},now,guard:"EXISTS(SELECT 1 FROM match_schedule_proposals WHERE league_id=? AND proposal_id=?)",args:[leagueId,proposalId]}),
    queueScheduleNotice(db,{eventId:"proposed:"+proposalId,leagueId,matchId,version:Number(match.schedule_version),kind:"proposed",payload:{proposalId,proposedStartAt,proposerTeamKey:proposer.teamKey,proposedByTmidNumber:access.actorTmidNumber,...(linked?{availability:linked}:{})},now,guard:"EXISTS(SELECT 1 FROM match_schedule_proposals WHERE league_id=? AND proposal_id=?)",args:[leagueId,proposalId]}),
  ]);

  if(!created[0]?.meta?.changes)return jsonError("schedule_proposal_stale",409);
  const proposal = await getProposal(db, leagueId, proposalId);

  return jsonNoStore(
    { status: "ok", proposal: publicProposal(proposal, []) },
    201,
  );
}

function resolveResponseTeam(access, proposal, requestedTeamKey) {
 const teams=[String(proposal.home_team_key),String(proposal.away_team_key)];
 const requested=String(requestedTeamKey??"").trim();
 if(requested&&!teams.includes(requested))return {ok:false,error:"invalid_team_key"};
 const actual=teams.filter(t=>ownsTeam(access,t,proposal));
 const allowed=access.isAdmin?teams:actual;
 const selected=requested||(allowed.length===1?allowed[0]:"");
 if(!selected)return {ok:false,error:allowed.length?"team_key_required":"forbidden"};
 if(!allowed.includes(selected))return {ok:false,error:"forbidden"};
 return {ok:true,teamKey:selected,authority:actual.includes(selected)?"franchise":"administrator"};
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

  const now=Math.floor(Date.now()/1000);
  if(Number(proposal.proposed_start_at)<=now)return jsonError("schedule_proposal_expired",409);
  const match=await getMatch(db,leagueId,proposal.match_id);
  if(!match)return jsonError("match_not_found",404);
  const window=await getMatchSchedulingWindow(db,leagueId,match,now);
  if(!withinSchedulingWindow(window,Number(proposal.proposed_start_at)))return jsonError("outside_competitive_window",409);
  const linked=proposal.availability_calendar_revision!=null;
  if(linked){
    if(!availabilityEnabled(env))return jsonError("availability_disabled",409);
    if(team.authority!=="franchise")return jsonError("forbidden",403);
    try{
      const state=await readFixtureAvailability(db,leagueId,match,window,now);
      overlapReference(state,Number(proposal.proposed_start_at),{calendarRevision:Number(proposal.availability_calendar_revision),scheduleVersion:Number(proposal.base_schedule_version),homeRevision:Number(proposal.availability_home_revision),awayRevision:Number(proposal.availability_away_revision)});
    }catch(e){if(!e.status)throw e;return jsonError(e.message,e.status);}
  }else if(availabilityEnabled(env)&&proposal.proposer_team_key!=="league")return jsonError("availability_overlap_required",409);
  const linkGuard=linked?" AND "+availabilityRevisionGuard("p.availability_calendar_revision","p.availability_home_revision","p.availability_away_revision")+" AND "+currentTeamAuthoritySql("?","?"):"";
  const valid=`EXISTS(SELECT 1 FROM match_schedule_proposals p JOIN matches ON matches.league_id=p.league_id AND matches.match_id=p.match_id WHERE p.league_id=? AND p.proposal_id=? AND p.status='open' AND p.base_schedule_version=matches.schedule_version AND p.proposed_start_at>? AND ${schedulableSql} AND ${calendarGuard}${linkGuard})`;
  const validArgs=[leagueId,proposalId,now,window.calendarRevision,...(linked?[access.actorTmidNumber,team.teamKey,now,now]:[])];
  const priorVoteGuard=linked?` AND NOT EXISTS(SELECT 1 FROM match_schedule_acknowledgements a WHERE a.proposal_id=? AND a.response='accepted' AND (a.authority<>'franchise' OR NOT ${currentTeamAuthoritySql("a.tmid_number","a.team_key")}))`:"";
  const priorVoteArgs=linked?[proposalId,now,now]:[];
  // All acknowledgement and resolution writes share one atomic D1 transaction.
  const actor=access.actorTmidNumber;
  const actionToken=crypto.randomUUID();
  const ownAck="EXISTS(SELECT 1 FROM match_schedule_acknowledgements WHERE league_id=? AND proposal_id=? AND team_key=? AND action_token=?)";
  const ownArgs=[leagueId,proposalId,team.teamKey,actionToken];
  const ack=db.prepare(`INSERT INTO match_schedule_acknowledgements(league_id,proposal_id,team_key,tmid_number,response,responded_at,action_token,authority)
    SELECT ?,?,?,?,?,?,?,? WHERE ${valid} AND NOT EXISTS(SELECT 1 FROM match_schedule_acknowledgements WHERE proposal_id=? AND team_key<>? AND tmid_number=?)
    ON CONFLICT(proposal_id,team_key) DO UPDATE SET tmid_number=excluded.tmid_number,response=excluded.response,responded_at=excluded.responded_at,action_token=excluded.action_token,authority=excluded.authority`).bind(leagueId,proposalId,team.teamKey,actor,response,now,actionToken,team.authority,...validArgs,proposalId,team.teamKey,actor);
  const steps=[ack];
  if(response==="rejected"){
    steps.push(db.prepare(`UPDATE match_schedule_proposals SET status='rejected',resolved_at=?,resolved_by_tmid_number=?,resolution_note='Rejected by authorized representative'
      WHERE league_id=? AND proposal_id=? AND status='open' AND ${ownAck} AND ${valid}`).bind(now,actor,leagueId,proposalId,...ownArgs,...validArgs));
    steps.push(db.prepare(`UPDATE matches SET status=CASE WHEN scheduled_start_at IS NOT NULL THEN 'scheduled' WHEN EXISTS(SELECT 1 FROM match_schedule_proposals p WHERE p.league_id=matches.league_id AND p.match_id=matches.match_id AND p.status='open' AND p.base_schedule_version=matches.schedule_version AND p.proposed_start_at>?) THEN 'proposal_open' ELSE 'unscheduled' END,updated_at=?
      WHERE league_id=? AND match_id=? AND ${ownAck} AND ${schedulableSql}`).bind(now,now,leagueId,proposal.match_id,...ownArgs));
  }else{
    steps.push(db.prepare(`UPDATE matches SET status='scheduled',scheduled_start_at=?,scheduled_by_tmid_number=?,schedule_version=schedule_version+1,schedule_commit_token=?,updated_at=?
      WHERE league_id=? AND match_id=? AND ${ownAck} AND ${schedulableSql} AND ${valid}
      AND (SELECT COUNT(DISTINCT tmid_number) FROM match_schedule_acknowledgements WHERE proposal_id=? AND response='accepted' AND team_key IN(matches.home_team_key,matches.away_team_key))=2
      AND NOT EXISTS(SELECT 1 FROM match_schedule_acknowledgements WHERE proposal_id=? AND response='rejected')${priorVoteGuard}`).bind(proposal.proposed_start_at,actor,proposalId,now,leagueId,proposal.match_id,...ownArgs,...validArgs,proposalId,proposalId,...priorVoteArgs));
    steps.push(db.prepare(`UPDATE match_schedule_proposals SET status='accepted',resolved_at=?,resolved_by_tmid_number=?,resolution_note='Accepted by two distinct authorized representatives'
      WHERE league_id=? AND proposal_id=? AND status='open' AND ${ownAck} AND EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)`).bind(now,actor,leagueId,proposalId,...ownArgs,leagueId,proposal.match_id,proposalId));
    steps.push(db.prepare(`UPDATE match_schedule_proposals SET status='superseded',resolved_at=?,resolved_by_tmid_number=?,resolution_note='Another proposed time was accepted'
      WHERE league_id=? AND match_id=? AND proposal_id<>? AND status='open' AND ${ownAck} AND EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)`).bind(now,actor,leagueId,proposal.match_id,proposalId,...ownArgs,leagueId,proposal.match_id,proposalId));
  }
  if(response==="rejected")steps.push(queueScheduleNotice(db,{eventId:"rejected:"+proposalId,leagueId,matchId:proposal.match_id,version:Number(proposal.base_schedule_version),kind:"rejected",payload:{proposalId,proposedStartAt:Number(proposal.proposed_start_at),rejectedByTmidNumber:actor},now,guard:ownAck+" AND EXISTS(SELECT 1 FROM match_schedule_proposals WHERE league_id=? AND proposal_id=? AND status='rejected')",args:[...ownArgs,leagueId,proposalId]}));
  else steps.push(queueScheduleNotice(db,{eventId:"committed:"+proposalId,leagueId,matchId:proposal.match_id,version:Number(proposal.base_schedule_version)+1,kind:"committed",payload:{proposalId,scheduledStartAt:Number(proposal.proposed_start_at)},now,guard:ownAck+" AND EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)",args:[...ownArgs,leagueId,proposal.match_id,proposalId]}));
  steps.push(guardedAudit(db,{leagueId,eventType:"match.schedule.responded",actorDiscordUserId,actorTmidNumber:actor,request:{proposalId,teamKey:team.teamKey,response,authority:team.authority},result:{matchId:proposal.match_id},now,guard:ownAck,args:ownArgs}));
  if(response==="accepted")steps.push(guardedAudit(db,{leagueId,eventType:"match.schedule.committed",actorDiscordUserId,actorTmidNumber:actor,request:{proposalId},result:{matchId:proposal.match_id,scheduledStartAt:Number(proposal.proposed_start_at),scheduleVersion:Number(proposal.base_schedule_version)+1},now,guard:ownAck+" AND EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)",args:[...ownArgs,leagueId,proposal.match_id,proposalId]}));
  const writes=await db.batch(steps);
  if(!writes[0]?.meta?.changes)return jsonError("schedule_proposal_stale_or_duplicate_actor",409);
  const committed=response==="accepted"&&Boolean(writes[1]?.meta?.changes);
  const rejected=response==="rejected"&&Boolean(writes[1]?.meta?.changes);
  const current=await getProposal(db,leagueId,proposalId);
  const acknowledgements=(await getAcknowledgements(db,[proposalId])).get(proposalId)??[];
  return jsonNoStore({status:"ok",committed,proposal:publicProposal(current,acknowledgements),...(committed?{match:publicMatch(await getMatch(db,leagueId,proposal.match_id))}:{})});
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

  if (!Number.isSafeInteger(scheduledStartAt)||scheduledStartAt<=0) {
    return jsonError("invalid_scheduled_time", 400);
  }
  if (!reason || reason.length > 500) {
    return jsonError("override_reason_required", 400);
  }

  const now = Math.floor(Date.now() / 1000);
  if(parsed.value?.confirm!==true||!Number.isSafeInteger(parsed.value.expectedScheduleVersion))return jsonError("override_confirmation_required",400);
  if(parsed.value.expectedScheduleVersion!==Number(match.schedule_version))return jsonError("schedule_version_conflict",409);
  const overrideToken = `override:${crypto.randomUUID()}`;
  const writes=await db.batch([
    db
      .prepare(
        `UPDATE matches
         SET status = 'scheduled',
             scheduled_start_at = ?,
             scheduled_by_tmid_number = ?,
             schedule_version = schedule_version + 1,
             schedule_commit_token = ?,
             updated_at = ?
         WHERE league_id = ? AND match_id = ? AND schedule_version=? AND ${schedulableSql}`,
      )
      .bind(
        scheduledStartAt,
        access.actorTmidNumber,
        overrideToken,
        now,
        leagueId,
        matchId,parsed.value.expectedScheduleVersion,
      ),
    db
      .prepare(
        `UPDATE match_schedule_proposals
         SET status = 'superseded',
             resolved_at = ?,
             resolved_by_tmid_number = ?,
             resolution_note = 'Superseded by staff scheduling override'
         WHERE league_id = ? AND match_id = ? AND status = 'open' AND EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)`,
      )
      .bind(now, access.actorTmidNumber, leagueId, matchId,leagueId,matchId,overrideToken),
    guardedAudit(db,{leagueId,eventType:"match.schedule.overridden",actorDiscordUserId,actorTmidNumber:access.actorTmidNumber,request:{matchId,scheduledStartAt,reason,expectedScheduleVersion:parsed.value.expectedScheduleVersion},result:{previousStartAt:match.scheduled_start_at,scheduleVersion:parsed.value.expectedScheduleVersion+1},now,guard:"EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)",args:[leagueId,matchId,overrideToken]}),
    queueScheduleNotice(db,{eventId:overrideToken,leagueId,matchId,version:parsed.value.expectedScheduleVersion+1,kind:"override",payload:{scheduledStartAt,actorTmidNumber:access.actorTmidNumber,reason},now,guard:"EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)",args:[leagueId,matchId,overrideToken]}),
  ]);

  if(!writes[0]?.meta?.changes)return jsonError("schedule_version_conflict",409);
  const updated = await getMatch(db, leagueId, matchId);
  return jsonNoStore({ status: "ok", match: publicMatch(updated) });
}

export async function postponeScheduledMatch(request,env,db,leagueId,actorDiscordUserId,matchId){
 const match=await getMatch(db,leagueId,matchId);
 if(!match)return jsonError("match_not_found",404);
 const access=await getSchedulingAccess(db,leagueId,actorDiscordUserId);
 if(!access.actorTmidNumber||!canForceMatchTime(access))return jsonError("forbidden",403);
 const parsed=await readJsonBody(request);if(!parsed.ok)return parsed.response;
 const now=Math.floor(Date.now()/1000);let p;
 try{p=normalizePostponement(parsed.value,now);}catch(error){return jsonError(error.message,400);}
 if(match.stage!=="regular")return jsonError("regular_match_required",409);
 if(p.expectedScheduleVersion!==Number(match.schedule_version))return jsonError("schedule_version_conflict",409);
 const window=await getMatchSchedulingWindow(db,leagueId,match,now);
 if(!window.effective)return jsonError("calendar_window_required",409);
 if(p.endsAt<=window.effective.endsAt)return jsonError("postponement_must_extend_window",400);
 const token="postpone:"+crypto.randomUUID(),version=p.expectedScheduleVersion+1;
 const guard="EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_commit_token=?)";
 const args=[leagueId,matchId,token];
 const writes=await db.batch([
  db.prepare(`UPDATE matches SET status='unscheduled',scheduled_start_at=NULL,scheduled_by_tmid_number=NULL,schedule_version=schedule_version+1,schedule_commit_token=?,updated_at=? WHERE league_id=? AND match_id=? AND schedule_version=? AND ${schedulableSql} AND ${calendarGuard}`).bind(token,now,leagueId,matchId,p.expectedScheduleVersion,window.calendarRevision),
  db.prepare(`INSERT INTO match_schedule_postponements(league_id,match_id,schedule_version,previous_start_at,window_starts_at,window_ends_at,deadline_at,reason,actor_tmid_number,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${guard}`).bind(leagueId,matchId,version,match.scheduled_start_at,p.startsAt,p.endsAt,p.deadlineAt,p.reason,access.actorTmidNumber,now,...args),
  db.prepare(`UPDATE match_schedule_proposals SET status='superseded',resolved_at=?,resolved_by_tmid_number=?,resolution_note='Superseded by postponement' WHERE league_id=? AND match_id=? AND status='open' AND ${guard}`).bind(now,access.actorTmidNumber,leagueId,matchId,...args),
  db.prepare(`INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_discord_user_id,actor_tmid_number,source,request_json,result_json,created_at) SELECT ?,?,'match.schedule.postponed',?,?,?,'activity',?,?,? WHERE ${guard}`).bind(crypto.randomUUID(),leagueId,now,actorDiscordUserId,access.actorTmidNumber,JSON.stringify(p),JSON.stringify({matchId,version,originalCompetitiveWeek:match.round_key}),now,...args),
  queueScheduleNotice(db,{eventId:token,leagueId,matchId,version,kind:"postponed",payload:{startsAt:p.startsAt,endsAt:p.endsAt,deadlineAt:p.deadlineAt},now,guard,args})
 ]);
 if(!writes[0]?.meta?.changes)return jsonError("schedule_version_conflict",409);
 const updated=await getMatch(db,leagueId,matchId);
 return jsonNoStore({status:"ok",match:publicMatch(updated),schedulingWindow:await getMatchSchedulingWindow(db,leagueId,updated,now)});
}
