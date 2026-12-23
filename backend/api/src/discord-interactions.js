import {readPlayerSeasonProfile,formatDiscordSeasonProfile} from './player-season-profile.js';
import {handleDiscordArchiveCommand} from './discord-archive-command.js';
import {handleDiscordStatsCommand,personalStatsCommandEnabled} from './discord-stats-command.js';
import {isSchedulingComponent,handleSchedulingComponent} from "./discord-scheduling-controls.js";
import {handleDiscordTestingPanel} from "./discord-testing-panel.js";
import {readDiscordPickBan,submitDiscordPickBan,readDiscordMatchRoom,formatDiscordPickBan,formatDiscordMatchRoom,discordMatchControlError,submitDiscordNcpWithdrawalVote,formatDiscordNcpWithdrawal} from "./discord-match-controls.js";
import {readDiscordRelevantMatches,formatDiscordRelevantMatches,formatDiscordMatchStatus} from "./discord-match-views.js";
import { handleReplaySubmit } from "./replay-manual-interactions.js";
import { getLeagueOverview } from "./league-public.js";
import { getLeagueLabels } from "./league-config.js";
import {
  getMyQuarantineState,
  submitQuarantineRecoveryAttempt,
} from "./quarantine.js";
import {
  closeTicketFromButton,
  createTicketFromSelection,
  ticketComponentKind,
  ticketOpenResponse,
} from "./ticket-interactions.js";
import { registerPlayer } from "./player-records.js";
import {readDiscordRecorderValidation,formatDiscordRecorderValidation} from "./discord-recorder-validation.js";
import {approveRecorderPairing,normalizeRecorderPairingCode} from "./recorder-pairing.js";
import {getPlayerIdentityByDiscord} from "./player-identity.js";
import {discordPlayerAutocomplete,readDiscordPlayerRoster,formatDiscordPlayerRoster} from "./discord-player-profile.js";
import {lookupDiscordPlayer,safePlayerText,playerInteractionScope,deferDiscordNickname} from "./discord-player-identity.js";
import {
  readMatchDayState, recordMatchConfirmation, initiateNcp, respondToNcp,
} from "./match-day.js";
import { LEAGUE_GUILD_ID } from "./discord-platform.js";

const textEncoder = new TextEncoder();

function hexToBytes(value) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(normalized)) {
    throw new Error("invalid_hex");
  }

  const output = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    output[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }
  return output;
}

async function verifyDiscordRequest(request, publicKeyHex) {
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");
  const publicKey = String(publicKeyHex ?? "").trim();

  if (!signature || !timestamp || !publicKey) return null;

  const body = await request.text();
  try {
    const importedKey = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"],
    );

    const valid = await crypto.subtle.verify(
      { name: "Ed25519" },
      importedKey,
      hexToBytes(signature),
      textEncoder.encode(timestamp + body),
    );

    return valid ? body : null;
  } catch (error) {
    console.error("Discord signature verification failed", error);
    return null;
  }
}

function interactionMessage(content, { ephemeral = true, components = [] } = {}) {
  return Response.json({
    type: 4,
    data: {
      content,
      components,
      allowed_mentions: { parse: [] },
      ...(ephemeral ? { flags: 64 } : {}),
    },
  });
}

function interactionPong() {
  return Response.json({ type: 1 });
}

function actorUser(interaction) {
  return interaction?.member?.user ?? interaction?.user ?? null;
}

function displayName(user) {
  return String(user?.global_name ?? "").trim() ||
    String(user?.username ?? "").trim() ||
    "Zenith Member";
}

function subcommand(interaction) {
  const option = Array.isArray(interaction?.data?.options)
    ? interaction.data.options.find((candidate) => candidate?.type === 1)
    : null;
  return option ?? null;
}

function optionValue(command, name) {
  if (!command || !Array.isArray(command.options)) return undefined;
  return command.options.find((option) => option?.name === name)?.value;
}

function requireDb(env) {
  const db = env?.OPS_CONTROL_DB;
  if (!db) throw new Error("OPS_CONTROL_DB is required");
  return db;
}

function friendlyRegistrationError(code) {
  switch (code) {
    case "invalid_tmio_link":
      return "That is not a valid Trackmania.io player profile link.";
    case "tmio_player_not_found":
      return "Trackmania.io could not find that player.";
    case "tmio_unavailable":
    case "tmio_invalid_response":
      return "Trackmania.io could not verify that account right now.";
    case "discord_already_registered":
      return "That Discord account is already registered with Zenith.";
    case "tm_account_already_registered":
      return "That Trackmania account is already linked to another Zenith identity.";
    case "player_registration_conflict":
      return "Zenith could not complete that registration because the identity is already in use.";
    case "season_registration_review_required":
    case "admission_required":
      return "Open the Zenith Activity and submit Season Registration for staff approval.";
    case "registration_membership_banned":
      return "This player is not eligible for registration. Contact league staff.";
    case "admission_account_mismatch":
      return "This Trackmania account differs from the linked Zenith identity. Contact staff if the account needs correction.";
    case "admission_identity_conflict":
      return "Your approved identity needs staff review before registration can continue.";
    default:
      return `Player registration failed (${code}).`;
  }
}

async function handlePlayerCommand(interaction, env, leagueId, ctx) {
  const actor = actorUser(interaction);
  if (!actor?.id) return interactionMessage("Discord could not identify your account.");

  const command = subcommand(interaction);
  if (!command) return interactionMessage("Choose a player action.");

  if (command.name === "show") {
    if (!playerInteractionScope(interaction)) return interactionMessage("Use this command in a configured Zenith server.");
    const player=await lookupDiscordPlayer(requireDb(env),leagueId,String(actor.id),{user:optionValue(command,"user"),tmid:optionValue(command,"tmid")});
    if(player.error)return interactionMessage(player.error);
    let roster={state:"unknown"};
    try{roster=await readDiscordPlayerRoster(requireDb(env),leagueId,player.tmid);}catch{}
    let seasonal="";
    if(String(env.ZENITH_PLAYER_PROFILE_ENABLED)==="true"&&interaction.guild_id===LEAGUE_GUILD_ID){
      try{seasonal=formatDiscordSeasonProfile(await readPlayerSeasonProfile(requireDb(env),{leagueId,actorDiscordId:String(actor.id),tmidNumber:Number(player.tmid.slice(2))}));}catch{seasonal="\nSeasonal profile unavailable.";}
    }
    return interactionMessage(`**${player.tmid}**\nTrackmania: **${safePlayerText(player.tmName)}**`+formatDiscordPlayerRoster(roster)+seasonal);
  }
  if (command.name === "nickname") {
    return deferDiscordNickname(interaction,env,leagueId,actor,displayName(actor),ctx);
  }

  if (command.name === "register") {
    const tmioLink = String(optionValue(command, "tmio") ?? "").trim();
    if (!tmioLink) return interactionMessage("A Trackmania.io player profile link is required.");

    const internalRequest = new Request("https://zenith.internal/v1/players", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        discordId: String(actor.id),
        discordName: displayName(actor),
        tmioLink,
      }),
    });

    const response = await registerPlayer(
      internalRequest,
      env,
      leagueId,
      String(actor.id),
      fetch,
      { activateMembership: true },
    );
    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      return interactionMessage(
        friendlyRegistrationError(String(body?.error ?? `http_${response.status}`)),
      );
    }

    const player = body?.player;
    return interactionMessage(
      [
        body?.created
          ? "Zenith registration complete. League membership is now active."
          : "Your approved Zenith registration is active; your Trackmania name was refreshed.",
        "",
        `**${String(player?.tmid ?? "")}**`,
        `Trackmania: **${String(player?.tmName ?? "")}**`,
      ].join("\n"),
    );
  }

  return interactionMessage("That player action is not supported yet.");
}

export async function handleRecorderCommand(interaction,env,leagueId){
 if(!playerInteractionScope(interaction))return interactionMessage("Use this command in a configured Zenith server.");
 const command=subcommand(interaction);
 const actor=interaction?.member?.user;
 if(!/^\d{17,20}$/.test(String(actor?.id??""))||actor.bot===true)return interactionMessage("Discord could not identify your account.");
 if(command?.name==="validate")return interactionMessage(formatDiscordRecorderValidation(await readDiscordRecorderValidation(requireDb(env),leagueId,String(actor.id))));
 if(command?.name!=="pair")return interactionMessage("That recorder action is not supported.");
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||!env.OPS_CONTROL_DB||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET)
  return interactionMessage("Ordinary recorder pairing is unavailable in this environment.");
 const args=command.options;
 const code=Array.isArray(args)&&args.length===1&&args[0]?.type===3&&args[0]?.name==="code"
  ?normalizeRecorderPairingCode(args[0].value):null;
 if(!code)return interactionMessage("Enter the pairing code shown in your Zenith Recorder. Do not share your code.");
 const identity=await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,String(actor.id));
 if(!identity||identity.membershipStatus!=="active")return interactionMessage("Complete your Zenith season registration before pairing a recorder.");
 const response=await approveRecorderPairing(env,leagueId,String(actor.id),code);
 const result=await response.json();
 if(response.ok&&result.status==="approved")return interactionMessage("Recorder pairing approved. Complete pairing in your plugin, then use `/recorder validate`.");
 if(result.error==="pairing_not_available")return interactionMessage("That pairing code is expired, already used or unavailable. Generate a new code in your recorder.");
 if(result.error==="registered_player_required")return interactionMessage("Complete your Zenith season registration before pairing a recorder.");
 return interactionMessage("Recorder pairing could not be confirmed. Check your plugin before retrying.");
}

async function readLeagueOverview(env, leagueId) {
  const response = await getLeagueOverview(
    requireDb(env),
    leagueId,
  );
  if (!response.ok) return null;
  return response.json();
}

async function handleTeamCommand(interaction, env, leagueId) {
  const [overview, labels] = await Promise.all([
    readLeagueOverview(env, leagueId),
    getLeagueLabels(requireDb(env), leagueId),
  ]);

  if (!overview) {
    return interactionMessage("Zenith could not load league teams.");
  }

  const raw = String(
    optionValue(interaction?.data, "franchise") ?? "",
  ).trim();

  if (!raw) {
    const franchises = Array.isArray(overview.franchises)
      ? overview.franchises
      : [];

    if (franchises.length === 0) {
      return interactionMessage(
        "No Zenith franchises are configured yet.",
        { ephemeral: false },
      );
    }

    const lines = franchises.map(
      (franchise) =>
        "• **" + String(franchise.displayName) +
        "** — " + String(franchise.franchiseKey),
    );

    return interactionMessage(
      [
        overview.activeSeason
          ? "**" + String(overview.activeSeason.name) + " Teams**"
          : "**Zenith Teams**",
        ...lines,
        "",
        "Use /team franchise:<key or name> for a roster.",
      ].join("\n"),
      { ephemeral: false },
    );
  }

  const normalized = raw.toLowerCase();
  const franchise = (overview.franchises ?? []).find(
    (candidate) =>
      String(candidate.franchiseKey).toLowerCase() === normalized ||
      String(candidate.displayName).toLowerCase() === normalized ||
      String(candidate.shortName ?? "").toLowerCase() === normalized,
  );

  if (!franchise) {
    return interactionMessage(
      "Zenith could not find that franchise.",
    );
  }

  const staffLines = (franchise.staff ?? []).map((staff) => {
    const label =
      labels["franchise.position." + String(staff.position)] ??
      String(staff.position).toUpperCase();

    return (
      "• **" + label + ":** " +
      String(staff.tmName) + " (" + String(staff.tmid) + ")" +
      (staff.temporary ? " · Temp" : "")
    );
  });

  const rosterLines = (franchise.roster ?? []).map((player) => {
    const label =
      labels["roster.role." + String(player.roleKey)] ??
      String(player.roleKey);

    return (
      "• **" + String(player.tmName) + "** (" +
      String(player.tmid) + ") · " + label
    );
  });

  const lines = [
    "**" + String(franchise.displayName) + "**",
    overview.activeSeason
      ? "Season: " + String(overview.activeSeason.name)
      : null,
    "",
    "**Roster**",
    ...(rosterLines.length > 0
      ? rosterLines
      : ["No active roster members."]),
    "",
    "**Franchise Staff**",
    ...(staffLines.length > 0
      ? staffLines
      : ["No active franchise staff."]),
  ].filter((value) => value != null);

  return interactionMessage(
    lines.join("\n").slice(0, 1950),
    { ephemeral: false },
  );
}

async function handleScheduleCommand(_interaction, env, leagueId) {
  const overview = await readLeagueOverview(env, leagueId);

  if (!overview) {
    return interactionMessage("Zenith could not load the schedule.");
  }

  if (!overview.activeSeason) {
    return interactionMessage(
      "There is no active Zenith season yet.",
      { ephemeral: false },
    );
  }

  const matches = Array.isArray(overview.matches)
    ? overview.matches
    : [];

  if (matches.length === 0) {
    return interactionMessage(
      "**" + String(overview.activeSeason.name) +
        "** has no configured matches yet.",
      { ephemeral: false },
    );
  }

  const lines = matches.slice(0, 15).map((match) => {
    const time =
      match.scheduledStartAt == null
        ? "Unscheduled"
        : "<t:" + Number(match.scheduledStartAt) + ":F>";

    const division = match.division
      ? " · " + String(match.division)
      : "";

    return (
      "• **" + String(match.homeName) + " vs " +
      String(match.awayName) + "** — " +
      String(match.roundKey) + division + " — " + time
    );
  });

  if (matches.length > 15) {
    lines.push(
      "…and " + String(matches.length - 15) +
      " more in the Zenith Activity.",
    );
  }

  return interactionMessage(
    [
      "**" + String(overview.activeSeason.name) + " Schedule**",
      ...lines,
    ].join("\n").slice(0, 1950),
    { ephemeral: false },
  );
}

async function handleQuarantineCommand(interaction, env, leagueId) {
  const actor = actorUser(interaction);
  if (!actor?.id) {
    return interactionMessage("Discord could not identify your account.");
  }

  const command = subcommand(interaction);
  if (!command) return interactionMessage("Choose a quarantine action.");

  const db = requireDb(env);

  if (command.name === "status") {
    const response = await getMyQuarantineState(
      db,
      leagueId,
      String(actor.id),
    );
    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      return interactionMessage("Zenith could not read your quarantine status.");
    }
    if (!body?.quarantined) {
      return interactionMessage("You do not have an active Zenith quarantine case.");
    }
    if (body?.case?.identityVerified) {
      return interactionMessage(
        "Your identity check has passed. A Zenith staff member must manually clear the quarantine.",
      );
    }
    return interactionMessage(
      "Your account is quarantined and is waiting for identity verification. Use /quarantine verify with your Trackmania account ID.",
    );
  }

  if (command.name === "verify") {
    const accountId = String(optionValue(command, "account_id") ?? "").trim();

    const recoveryRequest = new Request(
      "https://zenith.internal/api/activity/quarantine/recovery",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      },
    );

    const response = await submitQuarantineRecoveryAttempt(
      recoveryRequest,
      db,
      leagueId,
      String(actor.id),
    );
    const body = await response.json().catch(() => ({}));

    if (response.status === 429) {
      return interactionMessage(
        "Too many failed verification attempts. Try again later or contact Zenith staff.",
      );
    }
    if (!response.ok) {
      const error = String(body?.error ?? "");
      if (error === "no_active_quarantine_case") {
        return interactionMessage("You do not have an active Zenith quarantine case.");
      }
      if (error === "invalid_tm_account_id") {
        return interactionMessage("That Trackmania account ID is not valid.");
      }
      return interactionMessage("Zenith could not complete the identity check.");
    }

    if (body?.matched) {
      return interactionMessage(
        "Identity check passed. Your quarantine remains active until Zenith staff manually clears it.",
      );
    }

    return interactionMessage(
      "Identity check failed. The quarantine remains active.",
    );
  }

  return interactionMessage("That quarantine action is not supported.");
}


async function handleMatchCommand(interaction, env, leagueId) {
  if (String(interaction?.guild_id ?? "") !== LEAGUE_GUILD_ID) {
    return interactionMessage("Use match-day commands in the Zenith league server.");
  }
  const actor = actorUser(interaction);
  if (!actor?.id) return interactionMessage("Discord could not identify your account.");
  const command = subcommand(interaction);
  const db = requireDb(env);
  if(command?.name==="upcoming"){
    const cursor=optionValue(command,"cursor")??null;
    try{
      const page=await readDiscordRelevantMatches(db,{leagueId,discordUserId:String(actor.id),environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production",cursor});
      return interactionMessage(formatDiscordRelevantMatches(page));
    }catch(e){
      const messages={active_player_required:"Link an active Zenith player identity first.",invalid_or_expired_discovery_cursor:"Continuation expired or invalid; run /match upcoming again.",discovery_context_changed:"Match list changed; run /match upcoming again."};
      return interactionMessage(messages[e?.message]??"Relevant matches unavailable; try again later or use /schedule.");
    }
  }
  const matchId = String(optionValue(command, "match") ?? "").trim();
  if (!matchId || matchId.length > 120) return interactionMessage("A valid match ID is required.");
  if(["pick-ban","pick-ban-act","room","ncp-withdraw-vote"].includes(command?.name)){
    const args={leagueId,matchId,discordUserId:String(actor.id),environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"};
    try{
      if(command.name==="ncp-withdraw-vote"){
        const state=await submitDiscordNcpWithdrawalVote(db,{...args,input:{confirm:optionValue(command,"confirm"),proposalId:optionValue(command,"proposal"),teamKey:optionValue(command,"team"),response:optionValue(command,"response")}});
        return interactionMessage(formatDiscordNcpWithdrawal(state));
      }
      if(command.name==="room")return interactionMessage(formatDiscordMatchRoom(await readDiscordMatchRoom(db,args)));
      if(command.name==="pick-ban")return interactionMessage(formatDiscordPickBan(matchId,await readDiscordPickBan(db,args),optionValue(command,"page")??1));
      const result=await submitDiscordPickBan(db,{...args,interactionId:interaction.id,input:{
        confirm:optionValue(command,"confirm"),expectedGeneration:optionValue(command,"generation"),expectedScheduleVersion:optionValue(command,"schedule"),
        expectedRevision:optionValue(command,"revision"),side:optionValue(command,"side"),action:optionValue(command,"action"),mapKey:optionValue(command,"map")
      }});
      // A committed action is not a failure just because a subsequent read is unavailable.
      const message=result.replayed?"Previously recorded team action confirmed.":"Team action recorded.";
      try{return interactionMessage(message+"\n"+formatDiscordPickBan(matchId,await readDiscordPickBan(db,args)));}
      catch{return interactionMessage(message+" Refresh /match pick-ban for current status.");}
    }catch(e){return interactionMessage(discordMatchControlError(e));}
  }
  const teamKey = String(optionValue(command, "team") ?? "").trim();
  let result;
  if (command?.name === "status") {
    result = await readMatchDayState(db, leagueId, matchId, env.RECORDINGS_BUCKET);
  } else {
    let payload;
    if (command?.name === "checkin") {
      payload = { teamKey, response: optionValue(command, "response") };
    } else if (command?.name === "ncp") {
      payload = {
        teamKey,
        penalizedTeamKey: optionValue(command, "penalized"),
        reason: optionValue(command, "reason"),
      };
    } else if (command?.name === "ncp-respond") {
      payload = {
        teamKey,
        caseId: optionValue(command, "case"),
        response: optionValue(command, "response"),
      };
    } else {
      return interactionMessage("That match action is not supported yet.");
    }
    const request = new Request("https://zenith.internal/match-day", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const args = [request, db, leagueId, String(actor.id), matchId, env];
    result = command.name === "checkin"
      ? await recordMatchConfirmation(...args)
      : command.name === "ncp"
        ? await initiateNcp(...args)
        : await respondToNcp(...args);
  }
  const value = await result.json().catch(() => ({}));
  if (!result.ok) {
    return interactionMessage("Match action could not be completed: " +
      String(value?.error ?? "unknown_error") + ".");
  }
  // Successful writes retain their own outcome even if the canonical follow-up
  // read is temporarily unavailable. Do not misreport a committed action as failed.
  if(command?.name!=="status"){
    try{
      const refreshed=await readMatchDayState(db,leagueId,matchId,env.RECORDINGS_BUCKET);
      if(refreshed.ok)return interactionMessage(formatDiscordMatchStatus(await refreshed.json()));
    }catch{}
  }
  return interactionMessage(formatDiscordMatchStatus(value));
}

export async function handleDiscordInteraction(request, env, leagueId, ctx) {
  const rawBody = await verifyDiscordRequest(request, env?.DISCORD_PUBLIC_KEY);
  if (!rawBody) {
    return new Response("Invalid request signature.", { status: 401 });
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON.", { status: 400 });
  }

  if (interaction?.type === 1) {
    return interactionPong();
  }

  if(interaction?.type===4)return discordPlayerAutocomplete(interaction,env,leagueId);

  try {
    if (interaction?.type === 3) {
      if(isSchedulingComponent(interaction?.data?.custom_id)){
        if(!/^\d{10}$/.test(request.headers.get("x-signature-timestamp")??"")||Math.abs(Math.floor(Date.now()/1000)-Number(request.headers.get("x-signature-timestamp")))>300)return interactionMessage("Scheduling interaction expired.");
        return handleSchedulingComponent(interaction,env,requireDb(env),leagueId,ctx);
      }
      const ticketControl = ticketComponentKind(interaction?.data?.custom_id);
      if (ticketControl?.kind === "open") {
        return Response.json(ticketOpenResponse(interaction, env));
      }
      if (ticketControl?.kind === "tag") {
        if (!ctx?.waitUntil) {
          await createTicketFromSelection(interaction, env, leagueId);
          return Response.json({ type: 6 });
        }
        ctx.waitUntil(createTicketFromSelection(interaction, env, leagueId));
        return Response.json({ type: 6 });
      }
      if (ticketControl?.kind === "close") {
        if (!ctx?.waitUntil) {
          await closeTicketFromButton(
            interaction,
            env,
            leagueId,
            ticketControl.ticketNumber,
          );
        } else {
          ctx.waitUntil(
            closeTicketFromButton(
              interaction,
              env,
              leagueId,
              ticketControl.ticketNumber,
            ),
          );
        }
        return Response.json({
          type: 5,
          data: { flags: 64 },
        });
      }
      if (ticketControl?.kind === "invalid") {
        return interactionMessage("That ticket control is invalid.");
      }

      return interactionMessage("That Zenith control is not wired yet.");
    }

    if (interaction?.type === 5) {
      return interactionMessage("That Zenith form is not wired yet.");
    }

    if (interaction?.type !== 2) {
      return interactionMessage("That Discord interaction type is not supported yet.");
    }

    switch (interaction?.data?.name) {
      case "help":
        return interactionMessage(
          [
            "**Zenith Commands**",
            "• `/player register tmio:<link>` — link your Trackmania identity.",
            "• `/player show [user or tmid]` — search by Trackmania name or TMID and view a player profile.",
            "• `/player nickname` — refresh your Trackmania name and league nickname.",
            "• `/recorder pair code:<code>` — privately approve pairing with your own recorder.",
            "• `/recorder validate` — privately check your linked recorder.",
            "• `/team [franchise]` — list teams or view a roster.",
            "• `/schedule` — view the active season schedule.",
            ...(interaction.guild_id===LEAGUE_GUILD_ID&&personalStatsCommandEnabled(env)?["• `/stats export` — privately download your own match or reviewed scrim history."]:[]),
            "• `/match upcoming [cursor]` — find your relevant matches.",
            "• `/match status match:<id>` — check evidence and official result status.",
            "• `/match pick-ban` — view authorized team selection; `/match pick-ban-act` records a confirmed turn.",
            "• `/match room` — privately check personal room readiness (no join credentials).",
            "• `/match ncp-withdraw-vote` — confirm your franchise decision on an existing withdrawal proposal.",
            "• `/quarantine status` — privately check your recovery status.",
            "• `/quarantine verify account_id:<id>` — privately submit a recovery check.",
            "",
            "**Zenith Activity**",
            "Use the Zenith Activity (Apps → Zenith, or the `/launch` entry) for applications, season registration, scheduling proposals, staff inbox and authorized administration.",
            "Only use the official Zenith application for identity or recovery actions.",
          ].join("\n"),
        );
      case "scrim": {
        // This is a staged alias for the isolated lifecycle only, not a
        // production queue or a bypass of Test Team authorization.
        if(env.SCRIM_PLAYER_COMMANDS_ENABLED!=="true")return Response.json({type:4,data:{content:"Scrim commands are not available yet.",flags:64,allowed_mentions:{parse:[]}}});
        if(!/^\d{10}$/.test(request.headers.get("x-signature-timestamp")??"")||Math.abs(Math.floor(Date.now()/1000)-Number(request.headers.get("x-signature-timestamp")))>300)return interactionMessage("Scrim interaction expired.");
        const options=interaction.data.options??[];
        if(!Array.isArray(options))return interactionMessage("Invalid scrim command.");
        const action=options.length===1&&options[0]?.type===1&&["join","leave","status","checkin","retry"].includes(options[0].name)&&
          (options[0].options===undefined||Array.isArray(options[0].options)&&options[0].options.length===0)?options[0].name:null;
        if(!action)return interactionMessage("That scrim action is not available yet.");
        return handleDiscordTestingPanel({...interaction,data:{name:"testing",options:[{type:1,name:"queue-"+action}]}},env,leagueId,fetch,ctx);
      }
      case "archive":
        if(!/^\d{10}$/.test(request.headers.get("x-signature-timestamp")??"")||Math.abs(Math.floor(Date.now()/1000)-Number(request.headers.get("x-signature-timestamp")))>300)return interactionMessage("Archive interaction expired.");
        return handleDiscordArchiveCommand(interaction,env,leagueId);
      case "stats":
        if(!/^\d{10}$/.test(request.headers.get("x-signature-timestamp")??"")||Math.abs(Math.floor(Date.now()/1000)-Number(request.headers.get("x-signature-timestamp")))>300)return interactionMessage("Statistics export interaction expired.");
        return handleDiscordStatsCommand(interaction,env,leagueId,ctx);
      case "testing":
        if(!/^\d{10}$/.test(request.headers.get("x-signature-timestamp")??"")||Math.abs(Math.floor(Date.now()/1000)-Number(request.headers.get("x-signature-timestamp")))>300)return interactionMessage("Testing interaction expired.");
        return handleDiscordTestingPanel(interaction,env,leagueId,fetch,ctx);
      case "player":
        return handlePlayerCommand(interaction, env, leagueId, ctx);
      case "recorder":
        return handleRecorderCommand(interaction,env,leagueId);
      case "quarantine":
        return handleQuarantineCommand(interaction, env, leagueId);
      case "team":
        return handleTeamCommand(interaction, env, leagueId);
      case "schedule":
        return handleScheduleCommand(interaction, env, leagueId);
      case "replay":
        return Response.json(await handleReplaySubmit(interaction,env,leagueId,ctx));
      case "match":
        return handleMatchCommand(interaction, env, leagueId);
      default:
        return interactionMessage("That Zenith command is not wired yet.");
    }
  } catch (error) {
    console.error("Zenith Discord interaction failed", error);
    return interactionMessage("Zenith hit an internal error while processing that action.");
  }
}
