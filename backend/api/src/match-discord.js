import {availabilityDiscordEnabled,proposalButtons,schedulingOpsIds,schedulingRecipientIds} from "./scheduling/availability-notices.js";
import {deliverOperationalMessage} from "./discord-operational-delivery.js";

async function getMatchDisplay(db, leagueId, matchId) {
  const row = await db
    .prepare(
      `SELECT m.match_id, m.round_key, m.division, m.season_id,
              m.home_team_key, m.away_team_key,
              home.display_name AS home_name,
              away.display_name AS away_name
       FROM matches m
       INNER JOIN franchises home
         ON home.league_id = m.league_id
        AND home.franchise_key = m.home_team_key
       INNER JOIN franchises away
         ON away.league_id = m.league_id
        AND away.franchise_key = m.away_team_key
       WHERE m.league_id = ? AND m.match_id = ?`,
    )
    .bind(leagueId, matchId)
    .first();

  if (!row) return null;

  return {
    matchId: String(row.match_id),
    seasonId: String(row.season_id),
    roundKey: String(row.round_key),
    division: row.division == null ? null : String(row.division),
    homeTeamKey: String(row.home_team_key),
    awayTeamKey: String(row.away_team_key),
    homeName: String(row.home_name),
    awayName: String(row.away_name),
  };
}

async function postSchedulingMessage(env,db,leagueId,matchId,content,key="scheduling",eventKey=env?.OPERATIONAL_DELIVERY_KEY) {
 return deliverOperationalMessage(env,db,leagueId,key,eventKey,content);
}

function matchHeading(match) {
  const division = match.division ? ` · ${match.division}` : "";
  return `**${match.homeName} vs ${match.awayName}** — ${match.roundKey}${division}`;
}

export async function notifyScheduleProposal(
  env,
  db,
  leagueId,
  {
    matchId,
    proposalId,
    proposedStartAt,
    proposerTeamKey,
    proposedByTmidNumber,
    availability,
  },
) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };

  if(availability&&availabilityDiscordEnabled(env)){
    const ids=await schedulingRecipientIds(db,leagueId,{season_id:match.seasonId,division:match.division},[match.homeTeamKey,match.awayTeamKey],Math.floor(Date.now()/1000));
    return deliverOperationalMessage(env,db,leagueId,"scheduling",env.OPERATIONAL_DELIVERY_KEY,["### Match time proposed",matchHeading(match),ids.map(id=>"<@"+id+">").join(" "),"Time: <t:"+Number(proposedStartAt)+":F>","Both teams must explicitly accept. Selecting or proposing a time alone does not schedule it."].join("\n"),{components:proposalButtons(proposalId),mentionUsers:ids});
  }
  const proposer =
    proposerTeamKey === "league"
      ? "League staff"
      : proposerTeamKey === match.homeTeamKey
        ? match.homeName
        : proposerTeamKey === match.awayTeamKey
          ? match.awayName
          : proposerTeamKey;

  return postSchedulingMessage(
    env,
    db,
    leagueId,
    matchId,
    [
      "### Match time proposed",
      matchHeading(match),
      `Time: <t:${Number(proposedStartAt)}:F>`,
      `Proposed by: ${proposer}`,
      `Proposal: ${proposalId}`,
      "Open the Zenith Activity → Matches to accept or reject this time.",
    ].join("\n"),
  );
}

export async function notifyScheduleRejected(
  env,
  db,
  leagueId,
  {
    matchId,
    proposalId,
    proposedStartAt,
    rejectedByTmidNumber,
  },
) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };

  return postSchedulingMessage(
    env,
    db,
    leagueId,
    matchId,
    [
      "### Match time rejected",
      matchHeading(match),
      `Time: <t:${Number(proposedStartAt)}:F>`,
      `Proposal: ${proposalId}`,
    ].join("\n"),
  );
}

export async function notifyScheduleCommitted(
  env,
  db,
  leagueId,
  {
    matchId,
    proposalId,
    scheduledStartAt,
    acceptedByTmidNumbers = [],
    administratorAssisted = false,
  },
) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };

  const acceptedBy = [
    ...new Set(
      acceptedByTmidNumbers
        .map(Number)
        .filter((value) => Number.isSafeInteger(value) && value >= 1),
    ),
  ]
    .map((value) => `TM${value}`)
    .join(", ");

  return postSchedulingMessage(
    env,
    db,
    leagueId,
    matchId,
    [
      "### Match scheduled",
      matchHeading(match),
      `Official time: <t:${Number(scheduledStartAt)}:F>`,
      administratorAssisted ? "Administrator-assisted approval." : null,
      proposalId ? `Proposal: ${proposalId}` : null,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

export async function notifyScheduleOverride(
  env,
  db,
  leagueId,
  {
    matchId,
    scheduledStartAt,
    actorTmidNumber,
    reason,
    cancelled = false,
  },
) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };

  return postSchedulingMessage(
    env,
    db,
    leagueId,
    matchId,
    [
      cancelled ? "### Match cancelled by league staff" : "### Match time set by league staff",
      matchHeading(match),
      cancelled ? "The fixture has been cancelled. No automatic penalty has been applied." : `Official time: <t:${Number(scheduledStartAt)}:F>`,
      "Contact league staff for details.",
    ].join("\n"),
  );
}

export async function notifyMatchCheckinDue(env, db, leagueId, { matchId, dueAt, graceMinutes = 15, outstandingTeamKeys = [] }) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };
  return postSchedulingMessage(
    env, db, leagueId, matchId,
    [
      "### Match check-in due",
      matchHeading(match),
      String(graceMinutes) + "-minute match-day check-in reached: <t:" + Number(dueAt) + ":t>.",
      (outstandingTeamKeys.length ? "Awaiting confirmation from: "+outstandingTeamKeys.join(", ")+". " : "Both teams: ")+"Open Zenith Activity → Matches to confirm whether this match was played.",
      "If a team cannot field its roster, either team can request an NCP; both franchises must agree before it is processed.",
      "If played, submit your own independent recording. No NCP is automatic.",
    ].join("\n"),"match_day"
  );
}

export async function notifyNcpRequested(env, db, leagueId, { matchId, caseId, penalizedTeamKey }) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };
  return postSchedulingMessage(env, db, leagueId, matchId, [
    "### Non-Compete Penalty requested",
    matchHeading(match),
    "Proposed penalty: **" + penalizedTeamKey + "**",
    "Case: " + caseId,
    "No penalty has been applied. Both franchises must explicitly agree.",
    "Use /match ncp-respond or Zenith Activity → Matches.",
  ].join("\n"),"ncp",JSON.stringify(["requested",matchId,caseId]));
}

export async function notifyNcpDecision(env, db, leagueId, { matchId, caseId, status }) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };
  return postSchedulingMessage(env, db, leagueId, matchId, [
    "### NCP " + (status === "processed" ? "confirmed" : "rejected"),
    matchHeading(match),
    "Case: " + caseId,
    status === "processed"
      ? "Both teams agreed. The NCP outcome is recorded for future standings/usage processing."
      : "The NCP was not accepted. No penalty was applied.",
  ].join("\n"),"ncp",JSON.stringify(["decision",matchId,caseId,status]));
}

export async function notifySchedulePostponed(env,db,leagueId,{matchId,startsAt,endsAt,deadlineAt}){
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match)return {posted:false,skipped:true};
 return postSchedulingMessage(env,db,leagueId,matchId,["### Match postponed",matchHeading(match),"Original competitive week remains unchanged.","New play window: <t:"+Number(startsAt)+":F> to <t:"+Number(endsAt)+":F> (exclusive).","Scheduling deadline: <t:"+Number(deadlineAt)+":F>.","Open Zenith Activity → Matches to agree a new time."].join("\n"));
}
export async function notifyScheduleOverdue(env,db,leagueId,{matchId,deadlineAt}){
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match)return {posted:false,skipped:true};
 const content=["### Scheduling deadline passed",matchHeading(match),"Deadline: <t:"+Number(deadlineAt)+":F>.","No official time has been agreed. Contact the teams or Operations to resolve the schedule. No automatic penalty has been applied."];
 if(availabilityDiscordEnabled(env)){
  const ids=await schedulingOpsIds(db,leagueId,{division:match.division,home_team_key:match.homeTeamKey,away_team_key:match.awayTeamKey},Math.floor(Date.now()/1000));
  return deliverOperationalMessage(env,db,leagueId,"scheduling",env.OPERATIONAL_DELIVERY_KEY,[...content,ids.map(id=>"<@"+id+">").join(" ")].join("\n"),{mentionUsers:ids});
 }
 return postSchedulingMessage(env,db,leagueId,matchId,content.join("\n"));
}

export async function notifyMatchSubmissionMissing(env,db,leagueId,{matchId,teamKey,kind,deadlineAt}){
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match||![match.homeTeamKey,match.awayTeamKey].includes(teamKey)||!["request","overdue"].includes(kind))return {posted:false,skipped:true};
 const team=teamKey===match.homeTeamKey?match.homeName:match.awayName;
 return postSchedulingMessage(env,db,leagueId,matchId,[
  kind==="overdue"?"### Recording submission overdue":"### Recording submission requested",
  matchHeading(match),
  "Awaiting an independent recording from **"+team+"**.",
  deadlineAt==null?"Completion time is not yet established; submission timing is undetermined.":"Submission deadline: <t:"+Number(deadlineAt)+":F>.",
  "Submit your recording via Zenith Recorder or /replay submit. Keep the original file until the archive is confirmed.",
  "No automatic penalty has been applied."
 ].join("\n"),"recordings");
}

// Separate result transport: never log response bodies, credentials or staff
// reasons. A possibly accepted POST is not safe to blindly repeat.
export async function notifyMatchResultLifecycle(env,db,leagueId,{matchId,noticeKey,status,sourceKind,resultRevision,correctionRevision,matchOutcome,adjudicated}){
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match)return {state:"skipped",error:"match_not_found"};
 const safe=x=>String(x??"").replace(/[\r\n\u0000-\u001f\u007f]/g," ").replace(/[@<>`*_~|\\]/g,"").slice(0,120);
 const heading=status==="withdrawn_unresolved"?"NCP withdrawn — disposition unresolved":status==="under_review"?"Match result under review":resultRevision>0?"Corrected match result":correctionRevision>0?"Match result reaffirmed":"Match result published";
 const winner=matchOutcome==="home"?safe(match.homeName):matchOutcome==="away"?safe(match.awayName):"Draw";
 const lines=["### "+heading,safe(match.homeName)+" vs "+safe(match.awayName)+" — "+safe(match.roundKey),"Match ID: "+safe(matchId)];
 if(status==="resolved")lines.push("Official outcome: "+winner+(sourceKind==="ncp"?" (NCP)":"")+(adjudicated?" · administratively adjudicated":""));
 else lines.push("No confirmed current outcome. Original history retained; no automatic reschedule or accounting reversal.");
 lines.push("Result revision: "+resultRevision+" · Correction revision: "+correctionRevision,"Check /match status or Zenith Activity for current state.");
 return deliverOperationalMessage(env,db,leagueId,"results",noticeKey,lines.join("\n"));
}
