import { getPlayerIdentityByDiscord } from "./player-identity.js";

import {departmentTag, departmentTicketsEnabled, canAccessDepartmentTicket} from "./ticket-departments.js";
import {TICKETING_CONFIG} from "./discord-platform.js";
import {getActiveStaffAssignments,hasLeagueAdminAuthority,canAccessDepartmentItem} from "./staff-access.js";

async function canRead(db,leagueId,ticket,actor){
 if(ticket.opener_discord_user_id===actor)return true;
 if(departmentTag(ticket.tag))return canAccessDepartmentTicket(db,leagueId,actor,ticket.tag);
 const tag=TICKETING_CONFIG.tags.find(t=>t.id===ticket.tag);
 if(!tag)return false;
 const [assignments,admin]=await Promise.all([getActiveStaffAssignments(db,leagueId,actor),hasLeagueAdminAuthority(db,leagueId,actor)]);
 return canAccessDepartmentItem(assignments,tag.departmentKey??tag.id,"member",admin);
}

const MAX_TICKET_BODY_BYTES = 16 * 1024;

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

function normalizeSnowflake(value) {
  const id = String(value ?? "").trim();
  return /^\d{5,32}$/.test(id) ? id : "";
}

function normalizeTag(value) {
  const tag = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(tag) ? tag : "";
}

function normalizeTicketNumber(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

function normalizeHttpsUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
}

async function readJsonBody(request) {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return { ok: false, response: jsonError("content_type_must_be_application_json", 415) };
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_TICKET_BODY_BYTES) {
    return { ok: false, response: jsonError("request_too_large", 413) };
  }

  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

function publicTicket(row) {
  if (!row) return null;
  return {
    ticketNumber: Number(row.ticket_number),
    guildId: String(row.discord_guild_id),
    openerDiscordId: String(row.opener_discord_user_id),
    openerTmid:
      row.opener_tmid_number == null ? null : `TM${Number(row.opener_tmid_number)}`,
    openerTmidNumber:
      row.opener_tmid_number == null ? null : Number(row.opener_tmid_number),
    tag: String(row.tag),
    parentChannelId: String(row.parent_channel_id),
    threadId: row.thread_id == null ? null : String(row.thread_id),
    status: String(row.status),
    createdAt: Number(row.created_at),
    openedAt: row.opened_at == null ? null : Number(row.opened_at),
    closedAt: row.closed_at == null ? null : Number(row.closed_at),
    closedByDiscordId:
      row.closed_by_discord_user_id == null ? null : String(row.closed_by_discord_user_id),
    closedByTmid:
      row.closed_by_tmid_number == null ? null : `TM${Number(row.closed_by_tmid_number)}`,
    closedByTmidNumber:
      row.closed_by_tmid_number == null ? null : Number(row.closed_by_tmid_number),
    transcriptChannelId:
      row.transcript_channel_id == null ? null : String(row.transcript_channel_id),
    transcriptMessageId:
      row.transcript_message_id == null ? null : String(row.transcript_message_id),
    transcriptUrl: row.transcript_url == null ? null : String(row.transcript_url),
    routingRevision: Number(row.routing_revision??0),
    pendingTag: row.pending_tag??null,
    failureReason: row.failure_reason == null ? null : String(row.failure_reason),
  };
}

async function ensureSequence(db, leagueId) {
  await db
    .prepare(
      `INSERT INTO ticket_sequences (league_id, next_ticket_number)
       VALUES (?, 1)
       ON CONFLICT(league_id) DO NOTHING`,
    )
    .bind(leagueId)
    .run();
}

async function reserveTicketNumber(db, leagueId) {
  await ensureSequence(db, leagueId);
  const row = await db
    .prepare(
      `UPDATE ticket_sequences
       SET next_ticket_number = next_ticket_number + 1
       WHERE league_id = ?
       RETURNING next_ticket_number - 1 AS ticket_number`,
    )
    .bind(leagueId)
    .first();
  const number = normalizeTicketNumber(row?.ticket_number);
  if (!number) throw new Error("Unable to reserve ticket number");
  return number;
}

export async function getTicket(db, leagueId, ticketNumber) {
  return db
    .prepare(
      `SELECT * FROM tickets
       WHERE league_id = ? AND ticket_number = ?`,
    )
    .bind(leagueId, ticketNumber)
    .first();
}

async function getActiveTicketForOpener(db, leagueId, openerDiscordId) {
  return db
    .prepare(
      `SELECT * FROM tickets
       WHERE league_id = ? AND opener_discord_user_id = ?
         AND status IN ('creating', 'open')
       ORDER BY ticket_number DESC
       LIMIT 1`,
    )
    .bind(leagueId, openerDiscordId)
    .first();
}

async function createTicket(request, env, leagueId, actorDiscordId) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const guildId = normalizeSnowflake(body.value?.guildId);
  const openerDiscordId = normalizeSnowflake(body.value?.openerDiscordId);
  const parentChannelId = normalizeSnowflake(body.value?.parentChannelId);
  const tag = normalizeTag(body.value?.tag);
  if (!guildId) return jsonError("invalid_guild_id", 400);
  if (!openerDiscordId) return jsonError("invalid_opener_discord_id", 400);
  if (!parentChannelId) return jsonError("invalid_parent_channel_id", 400);
  if (!tag || (departmentTag(tag) && !departmentTicketsEnabled(env)) || (departmentTicketsEnabled(env)&&!departmentTag(tag)&&!TICKETING_CONFIG.tags.some(t=>t.id===tag))) return jsonError("invalid_ticket_tag", 400);
  if (openerDiscordId !== actorDiscordId) {
    return jsonError("ticket_actor_must_match_opener", 403);
  }

  const db = requireDb(env);
  const openerIdentity = await getPlayerIdentityByDiscord(db, leagueId, openerDiscordId);
  const existing = await getActiveTicketForOpener(db, leagueId, openerDiscordId);
  if (existing) {
    return jsonError("ticket_already_open", 409, { ticket: publicTicket(existing) });
  }

  const ticketNumber = await reserveTicketNumber(db, leagueId);
  const now = Math.floor(Date.now() / 1000);
  try {
    await db
      .prepare(
        `INSERT INTO tickets (
          league_id, ticket_number, discord_guild_id, opener_discord_user_id,
          opener_tmid_number, tag, parent_channel_id, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'creating', ?)`,
      )
      .bind(
        leagueId,
        ticketNumber,
        guildId,
        openerDiscordId,
        openerIdentity?.tmidNumber ?? null,
        tag,
        parentChannelId,
        now,
      )
      .run();
  } catch (error) {
    const active = await getActiveTicketForOpener(db, leagueId, openerDiscordId);
    if (active) {
      return jsonError("ticket_already_open", 409, { ticket: publicTicket(active) });
    }
    throw error;
  }

  const inserted = await getTicket(db, leagueId, ticketNumber);
  return jsonNoStore({ status: "ok", ticket: publicTicket(inserted) }, 201);
}

async function attachThread(request, env, leagueId, ticketNumber, actorDiscordId) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const threadId = normalizeSnowflake(body.value?.threadId);
  if (!threadId) return jsonError("invalid_thread_id", 400);

  const db = requireDb(env);
  const ticket = await getTicket(db, leagueId, ticketNumber);
  if (!ticket) return jsonError("ticket_not_found", 404);
  if(ticket.opener_discord_user_id!==actorDiscordId)return jsonError("forbidden",403);
  if (ticket.status === "open" && String(ticket.thread_id ?? "") === threadId) {
    return jsonNoStore({ status: "ok", ticket: publicTicket(ticket) });
  }
  if (ticket.status !== "creating") {
    return jsonError("ticket_not_creating", 409, { ticket: publicTicket(ticket) });
  }

  const now = Math.floor(Date.now() / 1000);
  try {
    await db
      .prepare(
        `UPDATE tickets
         SET thread_id = ?, status = 'open', opened_at = ?
         WHERE league_id = ? AND ticket_number = ? AND status = 'creating'`,
      )
      .bind(threadId, now, leagueId, ticketNumber)
      .run();
  } catch {
    return jsonError("ticket_thread_conflict", 409);
  }

  const updated = await getTicket(db, leagueId, ticketNumber);
  return jsonNoStore({ status: "ok", ticket: publicTicket(updated) });
}

async function failTicket(request, env, leagueId, ticketNumber, actorDiscordId) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const failureReason = String(body.value?.reason ?? "ticket_creation_failed").trim().slice(0, 500);

  const db = requireDb(env);
  const ticket = await getTicket(db, leagueId, ticketNumber);
  if (!ticket) return jsonError("ticket_not_found", 404);
  if(ticket.opener_discord_user_id!==actorDiscordId)return jsonError("forbidden",403);
  if (ticket.status === "failed") {
    return jsonNoStore({ status: "ok", ticket: publicTicket(ticket) });
  }
  if (ticket.status !== "creating") {
    return jsonError("ticket_not_creating", 409, { ticket: publicTicket(ticket) });
  }

  await db
    .prepare(
      `UPDATE tickets
       SET status = 'failed', failure_reason = ?
       WHERE league_id = ? AND ticket_number = ? AND status = 'creating'`,
    )
    .bind(failureReason || "ticket_creation_failed", leagueId, ticketNumber)
    .run();
  const updated = await getTicket(db, leagueId, ticketNumber);
  return jsonNoStore({ status: "ok", ticket: publicTicket(updated) });
}

async function closeTicket(request, env, leagueId, ticketNumber, actorDiscordId) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const transcriptChannelId = normalizeSnowflake(body.value?.transcriptChannelId);
  const transcriptMessageId = normalizeSnowflake(body.value?.transcriptMessageId);
  const transcriptUrl = normalizeHttpsUrl(body.value?.transcriptUrl);
  if (!transcriptChannelId) return jsonError("invalid_transcript_channel_id", 400);
  if (!transcriptMessageId) return jsonError("invalid_transcript_message_id", 400);
  if (!transcriptUrl) return jsonError("invalid_transcript_url", 400);

  const db = requireDb(env);
  const [ticket, closerIdentity] = await Promise.all([
    getTicket(db, leagueId, ticketNumber),
    getPlayerIdentityByDiscord(db, leagueId, actorDiscordId),
  ]);
  if (!ticket) return jsonError("ticket_not_found", 404);
  if((departmentTicketsEnabled(env)||departmentTag(ticket.tag))&&!(await canRead(db,leagueId,ticket,actorDiscordId)))return jsonError("forbidden",403);
  if(ticket.pending_tag)return jsonError("ticket_transfer_pending",409);
  if (ticket.status === "closed") {
    return jsonNoStore({ status: "ok", ticket: publicTicket(ticket) });
  }
  if (ticket.status !== "open") {
    return jsonError("ticket_not_open", 409, { ticket: publicTicket(ticket) });
  }

  const now = Math.floor(Date.now() / 1000);
  const managed=departmentTicketsEnabled(env)||!!departmentTag(ticket.tag);
  if(managed&&(!body.value?.routingToken||ticket.routing_token!==body.value.routingToken||ticket.routing_lease_until<=now))return jsonError("ticket_close_lock_required",409);
  const result=await db
    .prepare(
      `UPDATE tickets
       SET status = 'closed',
           closed_at = ?,
           closed_by_discord_user_id = ?,
           closed_by_tmid_number = ?,
           transcript_channel_id = ?,
           transcript_message_id = ?,
           transcript_url = ?
       WHERE league_id = ? AND ticket_number = ? AND status = 'open'`+(managed?" AND pending_tag IS NULL AND routing_token = ? AND routing_lease_until > ?":""),
    )
    .bind(
      now,
      actorDiscordId,
      closerIdentity?.tmidNumber ?? null,
      transcriptChannelId,
      transcriptMessageId,
      transcriptUrl,
      leagueId,
      ticketNumber,
      ...(managed?[body.value.routingToken,now]:[]),
    )
    .run();

  if(result.meta?.changes===0)return jsonError("ticket_close_conflict",409);
  const updated = await getTicket(db, leagueId, ticketNumber);
  return jsonNoStore({ status: "ok", ticket: publicTicket(updated) });
}

export async function handleTicketRecordRequest(
  request,
  url,
  env,
  leagueId,
  authorizeRequest,
) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "v1" || parts[1] !== "tickets") return null;

  const recognized =
    (parts.length === 2 && request.method === "POST") ||
    (parts.length === 3 && request.method === "GET") ||
    (parts.length === 4 && ["thread", "close", "fail"].includes(parts[3]));
  if (!recognized) return null;

  const authorization = await authorizeRequest(request, env);
  if (!authorization.ok) return authorization.response;

  if (parts.length === 2) {
    return createTicket(request, env, leagueId, authorization.actorDiscordId);
  }

  const ticketNumber = normalizeTicketNumber(parts[2]);
  if (!ticketNumber) return jsonError("invalid_ticket_number", 400);

  if (parts.length === 3 && request.method === "GET") {
    const ticket = await getTicket(requireDb(env), leagueId, ticketNumber);
    if(ticket&&(departmentTicketsEnabled(env)||departmentTag(ticket.tag))&&!(await canRead(requireDb(env),leagueId,ticket,authorization.actorDiscordId)))return jsonError("forbidden",403);
    return ticket
      ? jsonNoStore({ status: "ok", ticket: publicTicket(ticket) })
      : jsonError("ticket_not_found", 404);
  }

  if (parts[3] === "thread" && request.method === "PUT") {
    return attachThread(request, env, leagueId, ticketNumber, authorization.actorDiscordId);
  }
  if (parts[3] === "close" && request.method === "POST") {
    return closeTicket(request, env, leagueId, ticketNumber, authorization.actorDiscordId);
  }
  if (parts[3] === "fail" && request.method === "POST") {
    return failTicket(request, env, leagueId, ticketNumber, authorization.actorDiscordId);
  }

  return jsonError("method_not_allowed", 405);
}
