import { DISCORD_GUILD_IDS } from "./discord-platform.js";
import {
  getLeagueSetting,
} from "./league-config.js";
import {
  getPlayerIdentityByDiscord,
  getPlayerIdentityByTmid,
} from "./player-identity.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";
const MAX_FAILED_ATTEMPTS_PER_HOUR = 5;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function constantTimeEqual(left, right) {
  const a = String(left ?? "").toLowerCase();
  const b = String(right ?? "").toLowerCase();
  if (a.length !== b.length) return false;

  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function discordRoleRequest(env, discordUserId, roleId, method) {
  const token = String(env?.DISCORD_BOT_TOKEN ?? "").trim();
  const guildId = String(DISCORD_GUILD_IDS[0] ?? "").trim();

  if (!token) throw new Error("DISCORD_BOT_TOKEN is not configured.");
  if (!guildId) throw new Error("Zenith Discord guild is not configured.");

  const response = await fetch(
    `${DISCORD_API_BASE}/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`,
    {
      method,
      headers: { Authorization: `Bot ${token}` },
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Discord role ${method} failed (${response.status}): ${body.slice(0, 300)}`,
    );
  }
}

async function getOpenCaseByTmid(db, leagueId, tmidNumber) {
  return db
    .prepare(
      `SELECT *
       FROM quarantine_cases
       WHERE league_id = ?
         AND tmid_number = ?
         AND status IN ('open', 'identity_verified')
       ORDER BY opened_at DESC
       LIMIT 1`,
    )
    .bind(leagueId, tmidNumber)
    .first();
}

async function getCaseById(db, leagueId, caseId) {
  return db
    .prepare(
      `SELECT *
       FROM quarantine_cases
       WHERE league_id = ? AND case_id = ?`,
    )
    .bind(leagueId, caseId)
    .first();
}

function publicCase(row) {
  if (!row) return null;
  return {
    caseId: String(row.case_id),
    tmid: `TM${Number(row.tmid_number)}`,
    tmidNumber: Number(row.tmid_number),
    discordUserId: String(row.discord_user_id),
    status: String(row.status),
    triggerType: String(row.trigger_type),
    reason: String(row.reason ?? ""),
    openedByTmid: `TM${Number(row.opened_by_tmid_number)}`,
    openedAt: Number(row.opened_at),
    identityVerifiedAt:
      row.identity_verified_at == null
        ? null
        : Number(row.identity_verified_at),
    clearedAt:
      row.cleared_at == null ? null : Number(row.cleared_at),
    clearedByTmid:
      row.cleared_by_tmid_number == null
        ? null
        : `TM${Number(row.cleared_by_tmid_number)}`,
  };
}

async function appendAudit(
  db,
  { leagueId, eventType, actorTmidNumber, request = null, result = null },
) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO ops_audit_events (
        event_id, league_id, event_type, event_at, actor_tmid_number,
        source, request_json, result_json, created_at
      ) VALUES (?, ?, ?, ?, ?, 'activity', ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      leagueId,
      eventType,
      now,
      actorTmidNumber,
      request == null ? null : JSON.stringify(request),
      result == null ? null : JSON.stringify(result),
      now,
    )
    .run();
}

async function createInboxItem(db, leagueId, caseRow) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO staff_inbox_items (
        item_id, league_id, category, owner_department, minimum_position,
        urgency, status, entity_type, entity_id, title, summary,
        created_at, updated_at
      ) VALUES (?, ?, 'security', 'security', 'member',
                'high', 'open', 'quarantine_case', ?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET
        status = 'open',
        waiting_reason = NULL,
        resolution_note = NULL,
        resolved_by_tmid_number = NULL,
        resolved_at = NULL,
        summary = excluded.summary,
        updated_at = excluded.updated_at`,
    )
    .bind(
      `quarantine:${caseRow.case_id}`,
      leagueId,
      caseRow.case_id,
      `Quarantine — TM${Number(caseRow.tmid_number)}`,
      "Account is quarantined. Identity verification has not yet passed.",
      now,
      now,
    )
    .run();
}

async function setInboxVerificationState(db, leagueId, caseId, matched) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE staff_inbox_items
       SET status = 'open',
           waiting_reason = ?,
           summary = ?,
           updated_at = ?
       WHERE league_id = ? AND item_id = ?`,
    )
    .bind(
      matched
        ? "Identity check passed; manual staff clearance required."
        : "Identity check failed; quarantine remains active.",
      matched
        ? "Identity verification passed. Quarantine still requires manual staff clearance."
        : "Account is quarantined. A recovery verification attempt failed.",
      now,
      leagueId,
      `quarantine:${caseId}`,
    )
    .run();
}

async function resolveInboxItem(db, leagueId, caseId, actorTmidNumber) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE staff_inbox_items
       SET status = 'resolved',
           resolution_note = 'Quarantine manually cleared',
           resolved_by_tmid_number = ?,
           resolved_at = ?,
           updated_at = ?
       WHERE league_id = ? AND item_id = ?`,
    )
    .bind(
      actorTmidNumber,
      now,
      now,
      leagueId,
      `quarantine:${caseId}`,
    )
    .run();
}

async function quarantineRoleId(db, leagueId) {
  const value = await getLeagueSetting(
    db,
    leagueId,
    "discord.role.quarantine",
  );
  const roleId = String(value ?? "").trim();
  return /^\d{10,25}$/.test(roleId) ? roleId : "";
}

export async function openManualQuarantineCase(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const targetTmidNumber = Number(body.value?.tmidNumber);
  const reason = String(body.value?.reason ?? "").trim();

  if (!Number.isSafeInteger(targetTmidNumber) || targetTmidNumber < 1) {
    return jsonError("invalid_tmid", 400);
  }
  if (!reason || reason.length > 1000) {
    return jsonError("quarantine_reason_required", 400);
  }

  const roleId = await quarantineRoleId(db, leagueId);
  if (!roleId) return jsonError("quarantine_role_not_configured", 409);

  const target = await getPlayerIdentityByTmid(
    db,
    leagueId,
    targetTmidNumber,
  );
  if (!target) return jsonError("player_not_found", 404);

  const existing = await getOpenCaseByTmid(
    db,
    leagueId,
    targetTmidNumber,
  );
  if (existing) {
    return jsonError("quarantine_case_already_open", 409, {
      case: publicCase(existing),
    });
  }

  try {
    await discordRoleRequest(
      env,
      target.discordUserId,
      roleId,
      "PUT",
    );
  } catch (error) {
    console.error("Could not apply quarantine role", error);
    return jsonError("quarantine_role_apply_failed", 502);
  }

  const now = Math.floor(Date.now() / 1000);
  const caseId = crypto.randomUUID();

  try {
    await db
      .prepare(
        `INSERT INTO quarantine_cases (
          case_id, league_id, tmid_number, discord_user_id,
          status, trigger_type, opened_by_tmid_number, reason,
          opened_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'open', 'manual', ?, ?, ?, ?, ?)`,
      )
      .bind(
        caseId,
        leagueId,
        targetTmidNumber,
        target.discordUserId,
        actorTmidNumber,
        reason,
        now,
        now,
        now,
      )
      .run();
  } catch (error) {
    await discordRoleRequest(
      env,
      target.discordUserId,
      roleId,
      "DELETE",
    ).catch(() => null);
    throw error;
  }

  const row = await getCaseById(db, leagueId, caseId);
  await createInboxItem(db, leagueId, row);
  await appendAudit(db, {
    leagueId,
    eventType: "security.quarantine.opened",
    actorTmidNumber,
    request: {
      targetTmid: `TM${targetTmidNumber}`,
      reason,
    },
    result: {
      caseId,
      status: "open",
    },
  });

  return jsonNoStore(
    { status: "ok", case: publicCase(row) },
    201,
  );
}

export async function getQuarantineCaseForReview(
  db,
  leagueId,
  caseId,
) {
  const row = await getCaseById(db, leagueId, caseId);
  if (!row) return jsonError("quarantine_case_not_found", 404);

  return jsonNoStore({ case: publicCase(row) });
}

export async function getMyQuarantineState(
  db,
  leagueId,
  discordUserId,
) {
  const identity = await getPlayerIdentityByDiscord(
    db,
    leagueId,
    discordUserId,
  );
  if (!identity) return jsonNoStore({ quarantined: false, case: null });

  const row = await getOpenCaseByTmid(
    db,
    leagueId,
    identity.tmidNumber,
  );

  return jsonNoStore({
    quarantined: Boolean(row),
    case: row
      ? {
          caseId: String(row.case_id),
          status: String(row.status),
          identityVerified:
            String(row.status) === "identity_verified",
          openedAt: Number(row.opened_at),
        }
      : null,
  });
}

export async function submitQuarantineRecoveryAttempt(
  request,
  db,
  leagueId,
  discordUserId,
) {
  const identity = await getPlayerIdentityByDiscord(
    db,
    leagueId,
    discordUserId,
  );
  if (!identity) return jsonError("zenith_identity_required", 403);

  const row = await getOpenCaseByTmid(
    db,
    leagueId,
    identity.tmidNumber,
  );
  if (!row) return jsonError("no_active_quarantine_case", 404);

  if (String(row.status) === "identity_verified") {
    return jsonNoStore({
      status: "ok",
      matched: true,
      alreadyVerified: true,
    });
  }

  const now = Math.floor(Date.now() / 1000);
  const failed = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM quarantine_recovery_attempts
       WHERE case_id = ?
         AND matched = 0
         AND attempted_at >= ?`,
    )
    .bind(row.case_id, now - 3600)
    .first();

  if (Number(failed?.count ?? 0) >= MAX_FAILED_ATTEMPTS_PER_HOUR) {
    return jsonError("quarantine_recovery_rate_limited", 429);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const submitted = String(body.value?.accountId ?? "")
    .trim()
    .toLowerCase();
  if (!UUID_PATTERN.test(submitted)) {
    return jsonError("invalid_tm_account_id", 400);
  }

  const matched = constantTimeEqual(
    submitted,
    identity.tmAccountId,
  );

  await db
    .prepare(
      `INSERT INTO quarantine_recovery_attempts (
        attempt_id, case_id, matched, attempted_at
      ) VALUES (?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      row.case_id,
      matched ? 1 : 0,
      now,
    )
    .run();

  if (matched) {
    await db
      .prepare(
        `UPDATE quarantine_cases
         SET status = 'identity_verified',
             identity_verified_at = ?,
             updated_at = ?
         WHERE case_id = ?
           AND status = 'open'`,
      )
      .bind(now, now, row.case_id)
      .run();
  }

  await setInboxVerificationState(
    db,
    leagueId,
    String(row.case_id),
    matched,
  );

  return jsonNoStore({
    status: "ok",
    matched,
    manualClearanceRequired: matched,
  });
}

export async function clearQuarantineCase(
  request,
  env,
  db,
  leagueId,
  actorTmidNumber,
  caseId,
) {
  const row = await getCaseById(db, leagueId, caseId);
  if (!row) return jsonError("quarantine_case_not_found", 404);
  if (String(row.status) === "cleared") {
    return jsonNoStore({
      status: "ok",
      changed: false,
      case: publicCase(row),
    });
  }
  if (String(row.status) !== "identity_verified") {
    return jsonError("quarantine_identity_not_verified", 409);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const reason = String(body.value?.reason ?? "").trim();
  if (!reason || reason.length > 1000) {
    return jsonError("clearance_reason_required", 400);
  }

  const roleId = await quarantineRoleId(db, leagueId);
  if (!roleId) return jsonError("quarantine_role_not_configured", 409);

  try {
    await discordRoleRequest(
      env,
      String(row.discord_user_id),
      roleId,
      "DELETE",
    );
  } catch (error) {
    console.error("Could not remove quarantine role", error);
    return jsonError("quarantine_role_remove_failed", 502);
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE quarantine_cases
       SET status = 'cleared',
           cleared_at = ?,
           cleared_by_tmid_number = ?,
           updated_at = ?
       WHERE case_id = ?`,
    )
    .bind(
      now,
      actorTmidNumber,
      now,
      caseId,
    )
    .run();

  await resolveInboxItem(
    db,
    leagueId,
    caseId,
    actorTmidNumber,
  );

  await appendAudit(db, {
    leagueId,
    eventType: "security.quarantine.cleared",
    actorTmidNumber,
    request: {
      caseId,
      targetTmid: `TM${Number(row.tmid_number)}`,
      reason,
    },
    result: { status: "cleared" },
  });

  const updated = await getCaseById(db, leagueId, caseId);
  return jsonNoStore({
    status: "ok",
    changed: true,
    case: publicCase(updated),
  });
}
