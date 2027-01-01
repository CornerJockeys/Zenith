import {
  canAccessDepartmentItem,
  getActiveStaffAssignments,
  hasLeagueAdminAuthority,
  visibleDepartments,
} from "./staff-access.js";
import { departmentTag, canAccessTicketDepartment, departmentTicketsEnabled, DEPARTMENT_TICKET_TAGS } from "./ticket-departments.js";
import { requireTmidForDiscord } from "./player-identity.js";

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
}

function parseActions(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function canAccessInboxItem(assignments,row,isAdmin){
  if(row.category==="applications"&&row.entity_type==="application"&&row.applicant_season_id!=null)
    return isAdmin||assignments.some(a=>["member","lead","head"].includes(a.position));
  if(row.category==="tickets"&&row.entity_type==="ticket"&&departmentTag(row.owner_department))return canAccessTicketDepartment(assignments,row.owner_department,isAdmin);
  return canAccessDepartmentItem(assignments,row.owner_department,row.minimum_position,isAdmin);
}
function publicItem(row) {
  const application = row.category === "applications" && row.entity_type === "application";
  const applicantName = String(row.applicant_discord_name ?? "").trim().slice(0, 100) ||
    String(row.applicant_tm_name ?? "").trim().slice(0, 100) || "Applicant";
  const tmName = String(row.applicant_tm_name ?? "").trim().slice(0, 100);
  return {
    itemId: String(row.item_id),
    category: String(row.category),
    ownerDepartment: row.applicant_season_id!=null && application ? 'all_staff' : String(row.owner_department),
    minimumPosition: String(row.minimum_position),
    urgency: String(row.urgency),
    status: String(row.status),
    entityType: row.entity_type == null ? null : String(row.entity_type),
    entityId: row.entity_id == null ? null : String(row.entity_id),
    // Project verified names for legacy inbox rows as well as future submissions;
    // never fall back to raw Discord identifiers in staff-facing records.
    title: application ? `${row.applicant_season_id!=null?"Season Registration":"Application"}: ${applicantName}` : String(row.title),
    summary: application
      ? `Zenith ${row.applicant_season_id!=null?"season registration":"admission application"} from ${applicantName}${tmName ? ` (Trackmania: ${tmName})` : ""}.`
      : String(row.summary),
    actions: parseActions(row.actions_json),
    claimedByTmidNumber:
      row.claimed_by_tmid_number == null
        ? null
        : Number(row.claimed_by_tmid_number),
    claimedAt: row.claimed_at == null ? null : Number(row.claimed_at),
    waitingReason: row.waiting_reason == null ? null : String(row.waiting_reason),
    resolutionNote: row.resolution_note == null ? null : String(row.resolution_note),
    resolvedByTmidNumber:
      row.resolved_by_tmid_number == null
        ? null
        : Number(row.resolved_by_tmid_number),
    resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

async function getItem(db, leagueId, itemId) {
  return db
    .prepare(
      `SELECT si.*, a.discord_name AS applicant_discord_name, a.tm_name AS applicant_tm_name, a.season_id AS applicant_season_id
       FROM staff_inbox_items si
       LEFT JOIN applications a ON si.entity_type = 'application'
         AND a.application_id = si.entity_id AND a.league_id = si.league_id
       WHERE si.league_id = ? AND si.item_id = ?`,
    )
    .bind(leagueId, itemId)
    .first();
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

async function readJsonBody(request) {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

function textField(value, { required = false, max = 500 } = {}) {
  const normalized = String(value ?? "").trim();
  if (required && !normalized) return null;
  if (normalized.length > max) return null;
  return normalized;
}

async function authorizeItem(db, leagueId, actorDiscordId, itemId) {
  const [assignments, isAdmin, row] = await Promise.all([
    getActiveStaffAssignments(db, leagueId, actorDiscordId),
    hasLeagueAdminAuthority(db, leagueId, actorDiscordId),
    getItem(db, leagueId, itemId),
  ]);

  if (!row) {
    return { ok: false, response: jsonError("staff_inbox_item_not_found", 404) };
  }

  if (
    !canAccessInboxItem(assignments,row,isAdmin)
  ) {
    return { ok: false, response: jsonError("forbidden", 403) };
  }

  return { ok: true, assignments, row };
}

export async function listStaffInbox(
  db,
  leagueId,
  actorDiscordId,
  url,
  env={},
) {
  const [assignments, isAdmin] = await Promise.all([
    getActiveStaffAssignments(db, leagueId, actorDiscordId),
    hasLeagueAdminAuthority(db, leagueId, actorDiscordId),
  ]);

  if (assignments.length === 0 && !isAdmin) {
    return jsonError("staff_access_required", 403);
  }

  const requestedStatus = String(url.searchParams.get("status") ?? "")
    .trim()
    .toLowerCase();
  const allowedStatuses = new Set([
    "open",
    "claimed",
    "waiting",
    "escalated",
    "resolved",
  ]);

  const departments = visibleDepartments(assignments, isAdmin);
  const routing=departmentTicketsEnabled(env);
  let query = `SELECT si.*, ${routing?"t.ticket_number AS ticket_number,t.discord_guild_id AS ticket_guild,t.thread_id AS ticket_thread,t.tag AS ticket_tag,t.pending_tag AS ticket_pending,t.routing_revision AS ticket_revision,t.status AS ticket_status,":""} a.discord_name AS applicant_discord_name, a.tm_name AS applicant_tm_name, a.season_id AS applicant_season_id
    FROM staff_inbox_items si
    LEFT JOIN applications a ON si.entity_type = 'application'
      AND a.application_id = si.entity_id AND a.league_id = si.league_id
    ${routing?"LEFT JOIN tickets t ON si.entity_type='ticket' AND t.league_id=si.league_id AND CAST(t.ticket_number AS TEXT)=si.entity_id":""}
    WHERE si.league_id = ?`;
  const bindings = [leagueId];

  if (requestedStatus) {
    if (!allowedStatuses.has(requestedStatus)) {
      return jsonError("invalid_staff_inbox_status", 400);
    }
    query += " AND si.status = ?";
    bindings.push(requestedStatus);
  } else {
    query += " AND si.status <> 'resolved'";
  }

  if (departments !== null) {
    if (departments.length === 0) {
      return jsonNoStore({ items: [], admin: false });
    }
    const ticketDepartments=DEPARTMENT_TICKET_TAGS.filter(t=>canAccessTicketDepartment(assignments,t.id,false)).map(t=>t.id);
    query += ` AND (LOWER(si.owner_department) IN (${departments.map(() => "?").join(", ")}) OR (si.category=\'applications\' AND si.entity_type=\'application\' AND a.season_id IS NOT NULL) ${ticketDepartments.length?"OR (si.category='tickets' AND si.entity_type='ticket' AND LOWER(si.owner_department) IN ("+ticketDepartments.map(()=>"?").join(",")+"))":""})`;
    bindings.push(...departments,...ticketDepartments);
  }

  query += `
    ORDER BY
      CASE si.urgency
        WHEN 'critical' THEN 1
        WHEN 'high' THEN 2
        WHEN 'normal' THEN 3
        ELSE 4
      END,
      si.created_at ASC
    LIMIT 200`;

  const result = await db.prepare(query).bind(...bindings).all();

  const visible = (result?.results ?? [])
    .filter((row) =>
      canAccessInboxItem(assignments,row,isAdmin),
    )
    ;
  const items=visible.map(row=>{
    const item=publicItem(row);
    if(item.entityType!=="ticket"||!routing||row.ticket_status!=="open"||!/^\d{5,32}$/.test(row.ticket_guild)||!/^\d{5,32}$/.test(row.ticket_thread))return item;
    return {...item,ticket:{number:row.ticket_number,url:"https://discord.com/channels/"+row.ticket_guild+"/"+row.ticket_thread,revision:row.ticket_revision,pending:row.ticket_pending,departments:DEPARTMENT_TICKET_TAGS.filter(t=>row.ticket_pending?t.id===row.ticket_pending:t.id!==row.ticket_tag).map(({id,label})=>({id,label}))}};
  });

  return jsonNoStore({
    items,
    admin: isAdmin,
  });
}

export async function updateStaffInboxItem(
  request,
  db,
  leagueId,
  actorDiscordId,
  itemId,
  action,
  env={},
) {
  const [authorization, identity] = await Promise.all([
    authorizeItem(
      db,
      leagueId,
      actorDiscordId,
      itemId,
    ),
    requireTmidForDiscord(db, leagueId, actorDiscordId),
  ]);
  if (!authorization.ok) return authorization.response;
  if (!identity.ok) return jsonError("zenith_identity_required", 403);
  const actorTmidNumber = identity.tmidNumber;
  const ticketItem=authorization.row.category==="tickets"&&authorization.row.entity_type==="ticket";
  if(ticketItem&&(departmentTicketsEnabled(env)||departmentTag(authorization.row.owner_department))&&action==="resolve")return jsonError("close_ticket_in_discord",409);
  if(ticketItem&&(departmentTicketsEnabled(env)||departmentTag(authorization.row.owner_department))){
   const row=await db.prepare("SELECT pending_tag,status FROM tickets WHERE league_id=? AND ticket_number=?").bind(leagueId,Number(authorization.row.entity_id)).first();
   if(!row||row.pending_tag||row.status!=="open")return jsonError("ticket_busy_or_closed",409);
  }
  // Match verification decisions require the revision-bound competition workflow.
  if(authorization.row.entity_type==="match_verification")return jsonError("use_match_verification_case_actions",409);

  if (authorization.row.status === "resolved" && action !== "reopen") {
    return jsonError("staff_inbox_item_resolved", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  let body = {};
  if (["waiting", "resolve", "escalate"].includes(action)) {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return parsed.response;
    body = parsed.value ?? {};
  }

  if (action === "claim") {
    await db
      .prepare(
        `UPDATE staff_inbox_items
         SET status = 'claimed',
             claimed_by_tmid_number = ?,
             claimed_at = ?,
             waiting_reason = NULL,
             updated_at = ?
         WHERE league_id = ? AND item_id = ? AND owner_department = ?`,
      )
      .bind(actorTmidNumber, now, now, leagueId, itemId,authorization.row.owner_department)
      .run();
  } else if (action === "waiting") {
    const reason = textField(body.reason, { required: true, max: 500 });
    if (!reason) return jsonError("waiting_reason_required", 400);

    await db
      .prepare(
        `UPDATE staff_inbox_items
         SET status = 'waiting',
             waiting_reason = ?,
             updated_at = ?
         WHERE league_id = ? AND item_id = ? AND owner_department = ?`,
      )
      .bind(reason, now, leagueId, itemId,authorization.row.owner_department)
      .run();
  } else if (action === "escalate") {
    const note = textField(body.note, { required: false, max: 500 });
    if (note === null) return jsonError("invalid_escalation_note", 400);

    await db
      .prepare(
        `UPDATE staff_inbox_items
         SET status = 'escalated',
             waiting_reason = ?,
             updated_at = ?
         WHERE league_id = ? AND item_id = ? AND owner_department = ?`,
      )
      .bind(note || null, now, leagueId, itemId,authorization.row.owner_department)
      .run();
  } else if (action === "resolve") {
    if (authorization.row.category === "applications" && authorization.row.entity_type === "application") {
      const application = await db.prepare("SELECT status FROM applications WHERE league_id=? AND application_id=?")
        .bind(leagueId, authorization.row.entity_id).first();
      if (!application || !["accepted", "declined", "withdrawn"].includes(application.status))
        return jsonError("application_review_not_complete", 409);
    }
    const resolutionNote = textField(body.note, { required: true, max: 500 });
    if (!resolutionNote) return jsonError("resolution_note_required", 400);

    await db
      .prepare(
        `UPDATE staff_inbox_items
         SET status = 'resolved',
             resolution_note = ?,
             resolved_by_tmid_number = ?,
             resolved_at = ?,
             updated_at = ?
         WHERE league_id = ? AND item_id = ? AND owner_department = ?`,
      )
      .bind(
        resolutionNote,
        actorTmidNumber,
        now,
        now,
        leagueId,
        itemId,
        authorization.row.owner_department,
      )
      .run();
  } else {
    return jsonError("staff_inbox_action_not_found", 404);
  }

  const updated = await getItem(db, leagueId, itemId);
  if(ticketItem&&updated?.owner_department!==authorization.row.owner_department)return jsonError("ticket_department_changed",409);

  await appendAudit(db, {
    leagueId,
    eventType: `staff.inbox.${action}`,
    actorDiscordUserId: actorDiscordId,
    actorTmidNumber,
    request: { itemId, action },
    result: updated ? publicItem(updated) : null,
  });

  return jsonNoStore({
    status: "ok",
    item: publicItem(updated),
  });
}
