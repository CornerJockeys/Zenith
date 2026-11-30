import { getLeagueSetting } from "./league-config.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";

async function schedulingChannelId(db, leagueId) {
  const value = await getLeagueSetting(
    db,
    leagueId,
    "discord.channel.scheduling",
  );
  const channelId = String(value ?? "").trim();
  return /^\d{10,25}$/.test(channelId) ? channelId : "";
}

async function getMatchDisplay(db, leagueId, matchId) {
  const row = await db
    .prepare(
      `SELECT m.match_id, m.round_key, m.division,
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
    roundKey: String(row.round_key),
    division: row.division == null ? null : String(row.division),
    homeTeamKey: String(row.home_team_key),
    awayTeamKey: String(row.away_team_key),
    homeName: String(row.home_name),
    awayName: String(row.away_name),
  };
}

async function createNotificationFailure(
  db,
  leagueId,
  matchId,
  message,
) {
  const now = Math.floor(Date.now() / 1000);
  const itemId = `schedule-notify:${matchId}:${now}`;

  await db
    .prepare(
      `INSERT INTO staff_inbox_items (
        item_id, league_id, category, owner_department, minimum_position,
        urgency, status, entity_type, entity_id, title, summary,
        created_at, updated_at
      ) VALUES (?, ?, 'system', 'dev', 'member',
                'high', 'open', 'match', ?, ?, ?, ?, ?)`,
    )
    .bind(
      itemId,
      leagueId,
      matchId,
      "Discord scheduling notification failed",
      String(message).slice(0, 700),
      now,
      now,
    )
    .run();
}

async function postSchedulingMessage(
  env,
  db,
  leagueId,
  matchId,
  content,
) {
  const channelId = await schedulingChannelId(db, leagueId);
  if (!channelId) {
    return { posted: false, skipped: true };
  }

  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  if (!token) {
    if(!env?.SCHEDULE_OUTBOX_DELIVERY)await createNotificationFailure(
      db,
      leagueId,
      matchId,
      "DISCORD_BOT_TOKEN is not configured.",
    );
    return { posted: false, skipped: false };
  }

  try {
    const response = await fetch(
      `${DISCORD_API_BASE}/channels/${channelId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bot ${token}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          content,
          allowed_mentions: { parse: [] },
        }),
      },
    );

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `Discord API returned ${response.status}: ${body.slice(0, 300)}`,
      );
    }

    return { posted: true, skipped: false };
  } catch (error) {
    console.error("Scheduling Discord notification failed", error);
    if(!env?.SCHEDULE_OUTBOX_DELIVERY)await createNotificationFailure(
      db,
      leagueId,
      matchId,
      error instanceof Error ? error.message : String(error),
    );
    return { posted: false, skipped: false };
  }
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
  },
) {
  const match = await getMatchDisplay(db, leagueId, matchId);
  if (!match) return { posted: false, skipped: true };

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
      `Proposed by: ${proposer} (TM${Number(proposedByTmidNumber)})`,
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
      `Rejected by: TM${Number(rejectedByTmidNumber)}`,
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
      acceptedBy ? `Accepted by: ${acceptedBy}` : null,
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
      `Set by: TM${Number(actorTmidNumber)}`,
      `Reason: ${String(reason).slice(0, 500)}`,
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
    ].join("\n")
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
  ].join("\n"));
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
  ].join("\n"));
}

export async function notifySchedulePostponed(env,db,leagueId,{matchId,startsAt,endsAt,deadlineAt}){
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match)return {posted:false,skipped:true};
 return postSchedulingMessage(env,db,leagueId,matchId,["### Match postponed",matchHeading(match),"Original competitive week remains unchanged.","New play window: <t:"+Number(startsAt)+":F> to <t:"+Number(endsAt)+":F> (exclusive).","Scheduling deadline: <t:"+Number(deadlineAt)+":F>.","Open Zenith Activity → Matches to agree a new time."].join("\n"));
}
export async function notifyScheduleOverdue(env,db,leagueId,{matchId,deadlineAt}){
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match)return {posted:false,skipped:true};
 return postSchedulingMessage(env,db,leagueId,matchId,["### Scheduling deadline passed",matchHeading(match),"Deadline: <t:"+Number(deadlineAt)+":F>.","No official time has been agreed. Contact the teams or Operations to resolve the schedule. No automatic penalty has been applied."].join("\n"));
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
 ].join("\n"));
}

// Separate result transport: never log response bodies, credentials or staff
// reasons. A possibly accepted POST is not safe to blindly repeat.
export async function notifyMatchResultLifecycle(env,db,leagueId,{matchId,noticeKey,status,sourceKind,resultRevision,correctionRevision,matchOutcome,adjudicated}){
 const channelId=await schedulingChannelId(db,leagueId);
 if(!channelId)return {state:"skipped",error:"notification_not_configured"};
 const token=String(env?.DISCORD_BOT_TOKEN??"").trim();
 if(!token)return {state:"retry",error:"notification_not_configured"};
 const match=await getMatchDisplay(db,leagueId,matchId);
 if(!match)return {state:"skipped",error:"match_not_found"};
 const safe=x=>String(x??"").replace(/[\r\n\u0000-\u001f\u007f]/g," ").replace(/[@<>`*_~|\\]/g,"").slice(0,120);
 const heading=status==="withdrawn_unresolved"?"NCP withdrawn — disposition unresolved":status==="under_review"?"Match result under review":resultRevision>0?"Corrected match result":correctionRevision>0?"Match result reaffirmed":"Match result published";
 const winner=matchOutcome==="home"?safe(match.homeName):matchOutcome==="away"?safe(match.awayName):"Draw";
 const lines=["### "+heading,safe(match.homeName)+" vs "+safe(match.awayName)+" — "+safe(match.roundKey),"Match ID: "+safe(matchId)];
 if(status==="resolved")lines.push("Official outcome: "+winner+(sourceKind==="ncp"?" (NCP)":"")+(adjudicated?" · administratively adjudicated":""));
 else lines.push("No confirmed current outcome. Original history retained; no automatic reschedule or accounting reversal.");
 lines.push("Result revision: "+resultRevision+" · Correction revision: "+correctionRevision,"Check /match status or Zenith Activity for current state.");
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([leagueId,noticeKey])));
 const nonce=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("").slice(0,24);
 try{
  const response=await fetch(DISCORD_API_BASE+"/channels/"+channelId+"/messages",{method:"POST",headers:{Authorization:"Bot "+token,"Content-Type":"application/json"},signal:AbortSignal.timeout(10000),body:JSON.stringify({content:lines.join("\n"),allowed_mentions:{parse:[]},nonce,enforce_nonce:true})});
  if(response.ok)return {state:"sent"};
  if(response.status===429)return {state:"retry",error:"rate_limited"};
  if(response.status>=400&&response.status<500)return {state:"failed",error:"discord_rejected"};
  return {state:"uncertain",error:"delivery_unconfirmed"};
 }catch{return {state:"uncertain",error:"delivery_unconfirmed"};}
}
