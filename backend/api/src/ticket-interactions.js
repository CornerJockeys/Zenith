import { getPlayerIdentityByDiscord } from "./player-identity.js";
import { TICKETING_CONFIG } from "./discord-platform.js";
import {resolveWorkerServiceDestination} from "./discord-service-destination-routing.js";
import { departmentTag, DEPARTMENT_TICKET_TAGS, departmentTicketsEnabled, departmentStaffIds, canAccessDepartmentTicket } from "./ticket-departments.js";
import { handleTicketRecordRequest } from "./ticket-records.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";
const OPEN_BUTTON_ID = "zenith-ticket:open";
const TAG_SELECT_PREFIX = "zenith-ticket:tag:";
const CLOSE_BUTTON_PREFIX = "zenith-ticket:close:";

function requireConfig() {
  const config = TICKETING_CONFIG;
  if (
    !config?.guildId ||
    !config?.openChannelId ||
    !config?.transcriptChannelId ||
    !config?.staffGuildId ||
    !Array.isArray(config?.tags)
  ) {
    throw new Error("ticketing_not_configured");
  }
  return config;
}

const configuredRouting=env=>env?.ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED==="true";
async function ticketDestination(env,leagueId,key,legacyId){
 if(!configuredRouting(env))return legacyId;
 const route=await resolveWorkerServiceDestination(env,env.OPS_CONTROL_DB,leagueId,key);
 if(route.state==="ready")return route.channelId;
 if(route.state==="disabled"&&key.startsWith("ticket_staff."))return null;
 throw Error("ticket_destination_unavailable");
}

function actorUser(interaction) {
  return interaction?.member?.user ?? interaction?.user ?? null;
}

function safeThreadNamePart(value) {
  const normalized = String(value ?? "")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return normalized.slice(0, 32) || "member";
}

function threadUrl(guildId, threadId) {
  return `https://discord.com/channels/${guildId}/${threadId}`;
}

function messageUrl(guildId, channelId, messageId) {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

export async function discordFetch(env, path, init = {}) {
  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  if (!token) throw new Error("DISCORD_BOT_TOKEN is not configured.");

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bot ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${DISCORD_API_BASE}${path}`, {
    ...init,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  return response;
}

async function discordJson(env, path, init = {}) {
  const response = await discordFetch(env, path, init);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `Discord API ${init.method ?? "GET"} ${path} failed (${response.status}): ${JSON.stringify(body).slice(0, 500)}`,
    );
  }
  return body;
}

async function editOriginalInteraction(interaction, content, components = []) {
  const response = await fetch(
    `${DISCORD_API_BASE}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, components }),
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Discord interaction edit failed (${response.status}): ${body.slice(0, 500)}`,
    );
  }
}

async function callTicketRecord(
  env,
  leagueId,
  actorDiscordId,
  path,
  method,
  body,
) {
  const request = new Request(`https://zenith.internal${path}`, {
    method,
    ...(body == null
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });

  const response = await handleTicketRecordRequest(
    request,
    new URL(request.url),
    env,
    leagueId,
    async () => ({ ok: true, actorDiscordId }),
  );

  if (!response) throw new Error("ticket_route_not_found");
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body: payload };
}

function tagForId(config, tagId) {
  const department = departmentTag(tagId);
  if (department) return department;
  return config.tags.find(
    (tag) => String(tag?.id ?? "").trim().toLowerCase() ===
      String(tagId ?? "").trim().toLowerCase(),
  ) ?? null;
}

function ticketDepartmentKey(tag) {
  return String(
    tag?.departmentKey ?? tag?.id ?? "",
  ).trim().toLowerCase();
}

async function staffMemberIds(
  db,
  leagueId,
  tag,
) {
  if (departmentTag(tag.id)) return departmentStaffIds(db, leagueId, tag.id);
  const departmentKey = ticketDepartmentKey(tag);
  const now = Math.floor(Date.now() / 1000);

  const result = await db
    .prepare(
      `SELECT DISTINCT p.discord_user_id
       FROM staff_assignments sa
       INNER JOIN player_records p
         ON p.league_id = sa.league_id
        AND p.tmid_number = sa.tmid_number
       WHERE sa.league_id = ?
         AND LOWER(sa.department) = ?
         AND sa.status = 'active'
         AND sa.starts_at <= ?
         AND (sa.ends_at IS NULL OR sa.ends_at > ?)`,
    )
    .bind(
      leagueId,
      departmentKey,
      now,
      now,
    )
    .all();

  const staffIds = (result?.results ?? [])
    .map((row) => String(row.discord_user_id ?? ""))
    .filter(Boolean);

  if (staffIds.length > 0) {
    return [...new Set(staffIds)];
  }

  const admins = await db
    .prepare(
      `SELECT DISTINCT p.discord_user_id
       FROM league_admins la
       INNER JOIN player_records p
         ON p.league_id = la.league_id
        AND p.tmid_number = la.tmid_number
       WHERE la.league_id = ?
         AND la.status = 'active'`,
    )
    .bind(leagueId)
    .all();

  return [
    ...new Set(
      (admins?.results ?? [])
        .map((row) => String(row.discord_user_id ?? ""))
        .filter(Boolean),
    ),
  ];
}

async function isAssignedStaff(
  db,
  leagueId,
  tag,
  discordUserId,
) {
  if (departmentTag(tag.id)) return canAccessDepartmentTicket(db, leagueId, discordUserId, tag.id);
  const departmentKey = ticketDepartmentKey(tag);
  const now = Math.floor(Date.now() / 1000);

  const row = await db
    .prepare(
      `SELECT 1 AS allowed
       FROM player_records p
       WHERE p.league_id = ?
         AND p.discord_user_id = ?
         AND (
           EXISTS (
             SELECT 1
             FROM staff_assignments sa
             WHERE sa.league_id = p.league_id
               AND sa.tmid_number = p.tmid_number
               AND LOWER(sa.department) = ?
               AND sa.status = 'active'
               AND sa.starts_at <= ?
               AND (sa.ends_at IS NULL OR sa.ends_at > ?)
           )
           OR EXISTS (
             SELECT 1
             FROM league_admins la
             WHERE la.league_id = p.league_id
               AND la.tmid_number = p.tmid_number
               AND la.status = 'active'
           )
         )
       LIMIT 1`,
    )
    .bind(
      leagueId,
      discordUserId,
      departmentKey,
      now,
      now,
    )
    .first();

  return Boolean(row?.allowed);
}

function openTagSelectResponse(interaction, env) {
  const config = requireConfig();
  const actor = actorUser(interaction);
  if (!actor?.id) {
    return {
      type: 4,
      data: { content: "Discord could not identify your account.", flags: 64 },
    };
  }

  if (String(interaction.guild_id ?? "") !== String(config.guildId)) {
    return {
      type: 4,
      data: {
        content: "Tickets can only be opened in the Zenith league server.",
        flags: 64,
      },
    };
  }

  return {
    type: 4,
    data: {
      content: "What do you need help with?",
      flags: 64,
      components: [
        {
          type: 1,
          components: [
            {
              type: 3,
              custom_id: `${TAG_SELECT_PREFIX}${actor.id}`,
              placeholder: "What do you need help with?",
              min_values: 1,
              max_values: 1,
              options: (departmentTicketsEnabled(env) ? DEPARTMENT_TICKET_TAGS : config.tags).map((tag) => ({
                label: String(tag.label).slice(0, 100),
                value: String(tag.id),
                ...(departmentTicketsEnabled(env)&&tag.id==="general"?{default:true}:{}),
                description: `Open a private ${String(tag.label)} ticket`.slice(0, 100),
              })),
            },
          ],
        },
      ],
    },
  };
}

async function createInboxItem(db, leagueId, ticket, tag) {
  const now = Math.floor(Date.now() / 1000);
  const itemId = `ticket:${ticket.ticketNumber}`;
  await db
    .prepare(
      `INSERT INTO staff_inbox_items (
        item_id, league_id, category, owner_department, minimum_position,
        urgency, status, entity_type, entity_id, title, summary,
        created_at, updated_at
      ) VALUES (?, ?, 'tickets', ?, 'member', 'normal', 'open',
                'ticket', ?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO NOTHING`,
    )
    .bind(
      itemId,
      leagueId,
      ticketDepartmentKey(tag),
      String(ticket.ticketNumber),
      `Ticket #${ticket.ticketNumber} — ${String(tag.label)}`,
      "Private Discord ticket.",
      now,
      now,
    )
    .run();
}

async function resolveInboxItem(db, leagueId, ticketNumber, actorDiscordId) {
  const now = Math.floor(Date.now() / 1000);
  const identity = await getPlayerIdentityByDiscord(db, leagueId, actorDiscordId);
  await db
    .prepare(
      `UPDATE staff_inbox_items
       SET status = 'resolved',
           resolution_note = 'Discord ticket closed',
           resolved_by_tmid_number = ?,
           resolved_at = ?,
           updated_at = ?
       WHERE league_id = ?
         AND item_id = ?
         AND status <> 'resolved'`,
    )
    .bind(
      identity?.tmidNumber ?? null,
      now,
      now,
      leagueId,
      `ticket:${ticketNumber}`,
    )
    .run();
}

export async function createTicketFromSelection(
  interaction,
  env,
  leagueId,
) {
  const config = requireConfig();
  const actor = actorUser(interaction);
  const ownerId = String(interaction?.data?.custom_id ?? "").slice(
    TAG_SELECT_PREFIX.length,
  );

  if (!actor?.id || String(actor.id) !== ownerId) {
    await editOriginalInteraction(
      interaction,
      "Run the Open Ticket button yourself to create a ticket.",
      [],
    );
    return;
  }

  const tagId = Array.isArray(interaction?.data?.values)
    ? interaction.data.values[0]
    : "";
  const enabled=departmentTicketsEnabled(env);
  const selected=tagId??"";
  const tag=enabled ? departmentTag(selected||"general") : config.tags.find(t=>t.id===selected);
  if (!tag) {
    await editOriginalInteraction(
      interaction,
      "That ticket type is no longer configured.",
      [],
    );
    return;
  }

  let ticket = null;
  let threadId = null;

  try {
    const parentId=await ticketDestination(env,leagueId,"ticket_parent",config.openChannelId);
    if(String(interaction.guild_id??"")!==String(config.guildId)||String(interaction.channel_id??"")!==String(parentId))throw Error("ticket_parent_changed");
    const staffIds = await staffMemberIds(
      env.OPS_CONTROL_DB,
      leagueId,
      tag,
    );
    if (staffIds.length > 90) throw Error("ticket_department_membership_limit");
    if (staffIds.length === 0) {
      throw new Error("No configured Zenith staff were found for this ticket type.");
    }

    const created = await callTicketRecord(
      env,
      leagueId,
      String(actor.id),
      "/v1/tickets",
      "POST",
      {
        guildId: String(config.guildId),
        openerDiscordId: String(actor.id),
        tag: String(tag.id),
        parentChannelId: String(parentId),
      },
    );

    if (!created.ok) {
      if (created.status === 409 && created.body?.error === "ticket_already_open") {
        const existing = created.body?.ticket;
        const location = existing?.threadId
          ? ` ${threadUrl(config.guildId, existing.threadId)}`
          : "";
        await editOriginalInteraction(
          interaction,
          `You already have Ticket #${existing?.ticketNumber ?? "?"} open.${location}`,
          [],
        );
        return;
      }
      throw new Error(String(created.body?.error ?? "ticket_create_failed"));
    }

    ticket = created.body.ticket;

    if(configuredRouting(env)&&await ticketDestination(env,leagueId,"ticket_parent",config.openChannelId)!==parentId)throw Error("ticket_parent_changed");
    const thread = await discordJson(
      env,
      `/channels/${parentId}/threads`,
      {
        method: "POST",
        body: JSON.stringify({
          name: `ticket-${ticket.ticketNumber}-${safeThreadNamePart(actor.username)}`,
          type: 12,
          auto_archive_duration: 1440,
          invitable: false,
        }),
      },
    );
    threadId = String(thread.id);

    const openerAdded=await discordFetch(env, `/channels/${threadId}/thread-members/${actor.id}`, {method:"PUT"});
    if (!openerAdded.ok) throw Error("ticket_opener_add_failed");

    const staffAdds = await Promise.allSettled(
      staffIds.map(async (staffId) => {
        const response = await discordFetch(
          env,
          `/channels/${threadId}/thread-members/${staffId}`,
          { method: "PUT" },
        );
        if (!response.ok) throw new Error(`staff_add_${response.status}`);
      }),
    );
    const addedStaff = staffAdds.filter((result) => result.status === "fulfilled").length;
    if (addedStaff === 0 || (enabled && addedStaff!==staffIds.length)) {
      await discordFetch(env, `/channels/${threadId}`, { method: "DELETE" }).catch(() => null);
      await callTicketRecord(
        env,
        leagueId,
        String(actor.id),
        `/v1/tickets/${ticket.ticketNumber}/fail`,
        "POST",
        { reason: "no_staff_members_added_to_thread" },
      );
      throw new Error("No configured staff could be added to the ticket.");
    }

    const attached = await callTicketRecord(
      env,
      leagueId,
      String(actor.id),
      `/v1/tickets/${ticket.ticketNumber}/thread`,
      "PUT",
      { threadId },
    );
    if (!attached.ok) {
      throw new Error(String(attached.body?.error ?? "ticket_thread_attach_failed"));
    }
    ticket = attached.body.ticket;
    await createInboxItem(env.OPS_CONTROL_DB, leagueId, ticket, tag);

    await discordJson(env, `/channels/${threadId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content: `<@${actor.id}>`,
        embeds: [
          {
            title: `Ticket #${ticket.ticketNumber} — ${String(tag.label)}`,
            description:
              "This is a private ticket between you and the relevant Zenith staff. Explain what you need help with and staff will respond here.",
            fields: [
              { name: "Opened by", value: `<@${actor.id}>`, inline: true },
              { name: "Type", value: String(tag.label), inline: true },
            ],
          },
        ],
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 4,
                custom_id: `${CLOSE_BUTTON_PREFIX}${ticket.ticketNumber}`,
                label: "Close ticket",
              },
            ],
          },
        ],
        allowed_mentions: { users: [String(actor.id)] },
      }),
    });

    let staffDestination=null;
    try{if(!departmentTag(tag.id))staffDestination=await ticketDestination(env,leagueId,"ticket_staff."+tag.id,tag.staffChannelId);}catch{console.error("Ticket staff destination unavailable");}
    if (staffDestination) {
      await discordJson(env, `/channels/${staffDestination}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content: [
            `**New ${String(tag.label)} Ticket #${ticket.ticketNumber}**`,
            `Opened by: <@${actor.id}> (${actor.id})`,
            `Private ticket: ${threadUrl(config.guildId, threadId)}`,
            "",
            "Use this channel for internal discussion; send the player-facing response in the private ticket.",
          ].join("\n"),
          allowed_mentions: { parse: [] },
        }),
      }).catch(() => {
        console.error("Ticket staff-channel notification failed");
      });
    }

    await editOriginalInteraction(
      interaction,
      `Ticket #${ticket.ticketNumber} is open: ${threadUrl(config.guildId, threadId)}`,
      [],
    );
  } catch (error) {
    if (ticket?.status === "creating") {
      if(threadId)await discordFetch(env, `/channels/${threadId}`, {method:"DELETE"}).catch(()=>null);
      await callTicketRecord(
        env,
        leagueId,
        String(actor?.id ?? ""),
        `/v1/tickets/${ticket.ticketNumber}/fail`,
        "POST",
        { reason: error instanceof Error ? error.message : String(error) },
      ).catch(() => null);
    }

    console.error("Serverless ticket creation failed", error);
    await editOriginalInteraction(
      interaction,
      "Zenith could not create your private ticket. Please try again shortly or contact staff directly.",
      [],
    ).catch(() => null);
  }
}

async function collectTranscript(env, ticket, tagLabel) {
  const messages = [];
  let before = "";

  while (messages.length < 1000) {
    const query = new URLSearchParams({ limit: "100" });
    if (before) query.set("before", before);

    const batch = await discordJson(
      env,
      `/channels/${ticket.threadId}/messages?${query.toString()}`,
    );
    if (!Array.isArray(batch) || batch.length === 0) break;

    messages.push(...batch);
    if (batch.length < 100) break;
    before = String(batch[batch.length - 1]?.id ?? "");
    if (!before) break;
  }

  messages.sort(
    (left, right) =>
      new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime(),
  );

  const participantIds = [
    ...new Set(
      messages.map((message) => String(message?.author?.id ?? "")).filter(Boolean),
    ),
  ];

  const lines = [
    `Zenith Ticket #${ticket.ticketNumber}`,
    `Type: ${tagLabel}`,
    `Opened by: ${ticket.openerDiscordId}`,
    `Thread: ${ticket.threadId ?? "unknown"}`,
    `Created: ${new Date(ticket.createdAt * 1000).toISOString()}`,
    `Messages: ${messages.length}`,
    `Participants: ${participantIds.join(", ") || "none"}`,
    "",
    "--- Transcript ---",
    "",
  ];

  for (const message of messages) {
    const stamp = String(message.timestamp ?? "");
    const author = `${String(message?.author?.username ?? "unknown")} (${String(message?.author?.id ?? "unknown")})`;
    const content = String(message?.content ?? "").trim() || "[no text content]";
    lines.push(`[${stamp}] ${author}: ${content}`);

    for (const attachment of message?.attachments ?? []) {
      lines.push(
        `  Attachment: ${String(attachment?.filename ?? "attachment")} — ${String(attachment?.url ?? "")}`,
      );
    }
    if (Array.isArray(message?.embeds) && message.embeds.length > 0) {
      lines.push(`  Embeds: ${message.embeds.length}`);
    }
    lines.push("");
  }

  return {
    text: lines.join("\n"),
    messageCount: messages.length,
    participantIds,
  };
}

async function postTranscript(env, config, ticket, tag, actorId, transcript) {
  const payload = {
    embeds: [
      {
        title: `Ticket #${ticket.ticketNumber} in Zenith`,
        fields: [
          { name: "Type", value: String(tag.label), inline: true },
          { name: "Created by", value: `<@${ticket.openerDiscordId}>`, inline: true },
          { name: "Closed by", value: `<@${actorId}>`, inline: true },
          { name: "Messages", value: String(transcript.messageCount), inline: true },
          {
            name: "Participants",
            value:
              transcript.participantIds.map((id) => `<@${id}>`).join(" ") ||
              "No participants",
          },
        ],
      },
    ],
    allowed_mentions: { parse: [] },
  };

  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  form.append(
    "files[0]",
    new Blob([transcript.text], { type: "text/plain;charset=utf-8" }),
    `zenith-ticket-${ticket.ticketNumber}.txt`,
  );

  const response = await discordJson(
    env,
    `/channels/${config.transcriptChannelId}/messages`,
    { method: "POST", body: form },
  );

  return {
    messageId: String(response.id),
    url: messageUrl(
      config.guildId,
      config.transcriptChannelId,
      String(response.id),
    ),
  };
}

export async function closeTicketFromButton(
  interaction,
  env,
  leagueId,
  ticketNumber,
) {
  const config = requireConfig();
  const actor = actorUser(interaction);
  if (!actor?.id) return;
  let routingToken=null;

  try {
    const ticketResult = await callTicketRecord(
      env,
      leagueId,
      String(actor.id),
      `/v1/tickets/${ticketNumber}`,
      "GET",
      null,
    );
    if (!ticketResult.ok) {
      await editOriginalInteraction(interaction, "Zenith could not find that ticket.", []);
      return;
    }

    const ticket = ticketResult.body.ticket;
    if (ticket.status !== "open" || !ticket.threadId) {
      await editOriginalInteraction(interaction, "That ticket is no longer open.", []);
      return;
    }
    if (String(interaction.channel_id ?? "") !== String(ticket.threadId)) {
      await editOriginalInteraction(
        interaction,
        "That close control does not belong to this ticket thread.",
        [],
      );
      return;
    }

    const tag = tagForId(config, ticket.tag);
    if (!tag) {
      await editOriginalInteraction(
        interaction,
        "That ticket type is no longer configured. Contact an administrator.",
        [],
      );
      return;
    }

    const allowed =
      String(actor.id) === String(ticket.openerDiscordId) ||
      await isAssignedStaff(
        env.OPS_CONTROL_DB,
        leagueId,
        tag,
        String(actor.id),
      );

    if (!allowed) {
      await editOriginalInteraction(
        interaction,
        "Only the ticket opener or assigned Zenith staff can close this ticket.",
        [],
      );
      return;
    }

    if(ticket.pendingTag){await editOriginalInteraction(interaction,"Ticket transfer pending. Staff must finish it before closing.",[]);return;}
    if(departmentTicketsEnabled(env)||departmentTag(ticket.tag)){
      routingToken=crypto.randomUUID();
      const now=Math.floor(Date.now()/1000);
      const locked=await env.OPS_CONTROL_DB.prepare("UPDATE tickets SET routing_token=?,routing_lease_until=?,routing_actor_discord_id=? WHERE league_id=? AND ticket_number=? AND status='open' AND pending_tag IS NULL AND routing_revision=? AND routing_lease_until<=?").bind(routingToken,now+900,String(actor.id),leagueId,ticketNumber,ticket.routingRevision,now).run();
      if(locked.meta?.changes!==1){await editOriginalInteraction(interaction,"Ticket is busy. Try again shortly.",[]);return;}
    }
    const transcript = await collectTranscript(env, ticket, String(tag.label));
    const transcriptChannelId=await ticketDestination(env,leagueId,"ticket_transcripts",config.transcriptChannelId);
    const saved = await postTranscript(
      env,
      {...config,transcriptChannelId},
      ticket,
      tag,
      String(actor.id),
      transcript,
    );

    const closed = await callTicketRecord(
      env,
      leagueId,
      String(actor.id),
      `/v1/tickets/${ticketNumber}/close`,
      "POST",
      {
        transcriptChannelId: String(transcriptChannelId),
        transcriptMessageId: saved.messageId,
        transcriptUrl: saved.url,
        ...(routingToken?{routingToken}:{}),
      },
    );
    if (!closed.ok) {
      throw new Error(String(closed.body?.error ?? "ticket_close_failed"));
    }

    await resolveInboxItem(
      env.OPS_CONTROL_DB,
      leagueId,
      ticketNumber,
      String(actor.id),
    );

    await discordJson(env, `/channels/${ticket.threadId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content: `Ticket #${ticketNumber} closed by <@${actor.id}>. A transcript has been saved for staff.`,
        allowed_mentions: { users: [String(actor.id)] },
      }),
    });

    await discordJson(env, `/channels/${ticket.threadId}`, {
      method: "PATCH",
      body: JSON.stringify({ locked: true, archived: true }),
    });

    await editOriginalInteraction(
      interaction,
      `Ticket #${ticketNumber} is closed and the transcript has been saved.`,
      [],
    );
  } catch (error) {
    console.error(`Serverless ticket #${ticketNumber} close failed`, error);
    await editOriginalInteraction(
      interaction,
      "Zenith could not close this ticket cleanly. It has been left open so staff can try again.",
      [],
    ).catch(() => null);
  } finally {
    if(routingToken)await env.OPS_CONTROL_DB.prepare("UPDATE tickets SET routing_token=NULL,routing_lease_until=0,routing_actor_discord_id=NULL WHERE league_id=? AND ticket_number=? AND routing_token=?").bind(leagueId,ticketNumber,routingToken).run().catch(()=>null);
  }
}

export function ticketComponentKind(customId) {
  const value = String(customId ?? "");
  if (value === OPEN_BUTTON_ID) return { kind: "open" };
  if (value.startsWith(TAG_SELECT_PREFIX)) return { kind: "tag" };
  if (value.startsWith(CLOSE_BUTTON_PREFIX)) {
    const ticketNumber = Number(value.slice(CLOSE_BUTTON_PREFIX.length));
    return Number.isSafeInteger(ticketNumber) && ticketNumber > 0
      ? { kind: "close", ticketNumber }
      : { kind: "invalid" };
  }
  return null;
}

export function ticketOpenResponse(interaction, env) {
  return openTagSelectResponse(interaction, env);
}
