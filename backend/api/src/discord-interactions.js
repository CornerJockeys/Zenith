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

async function safePlayerByDiscord(db, leagueId, discordUserId) {
  const row = await db
    .prepare(
      `SELECT tmid_number, tm_name
       FROM player_records
       WHERE league_id = ? AND discord_user_id = ?`,
    )
    .bind(leagueId, discordUserId)
    .first();

  if (!row) return null;
  return {
    tmid: `TM${Number(row.tmid_number)}`,
    tmName: String(row.tm_name),
  };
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
    default:
      return `Player registration failed (${code}).`;
  }
}

async function handlePlayerCommand(interaction, env, leagueId) {
  const actor = actorUser(interaction);
  if (!actor?.id) return interactionMessage("Discord could not identify your account.");

  const command = subcommand(interaction);
  if (!command) return interactionMessage("Choose a player action.");

  if (command.name === "show") {
    const targetId = String(optionValue(command, "user") ?? actor.id);
    const player = await safePlayerByDiscord(requireDb(env), leagueId, targetId);
    if (!player) {
      return interactionMessage("That Discord account does not have a Zenith player identity yet.");
    }

    return interactionMessage(
      `**${player.tmid}**\nTrackmania: **${player.tmName}**`,
    );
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
      { activateMembership: false },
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
          ? "Zenith player identity linked. League membership still requires an accepted application."
          : "Your Zenith identity was already linked; your Trackmania name was refreshed.",
        "",
        `**${String(player?.tmid ?? "")}**`,
        `Trackmania: **${String(player?.tmName ?? "")}**`,
      ].join("\n"),
    );
  }

  return interactionMessage("That player action is not supported yet.");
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

  try {
    if (interaction?.type === 3) {
      const ticketControl = ticketComponentKind(interaction?.data?.custom_id);
      if (ticketControl?.kind === "open") {
        return Response.json(ticketOpenResponse(interaction));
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
      case "player":
        return handlePlayerCommand(interaction, env, leagueId);
      case "quarantine":
        return handleQuarantineCommand(interaction, env, leagueId);
      default:
        return interactionMessage("That Zenith command is not wired yet.");
    }
  } catch (error) {
    console.error("Zenith Discord interaction failed", error);
    return interactionMessage("Zenith hit an internal error while processing that action.");
  }
}
