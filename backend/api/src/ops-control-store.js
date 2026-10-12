const DB_BINDING_NAME = "OPS_CONTROL_DB";

function requireText(value, field) {
  const normalized = String(value ?? "").trim();
  if (!normalized) throw new Error(`${field}_required`);
  return normalized;
}

function optionalText(value) {
  const normalized = String(value ?? "").trim();
  return normalized || null;
}

function requireInteger(value, field) {
  const number = Number(value);
  if (!Number.isInteger(number)) throw new Error(`${field}_must_be_integer`);
  return number;
}

function encodeJson(value, field) {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    throw new Error(`${field}_must_be_json_serializable`);
  }
}

export function getOpsControlStoreState(env) {
  const db = env?.[DB_BINDING_NAME];
  return {
    configured: Boolean(db && typeof db.prepare === "function"),
    binding: DB_BINDING_NAME,
  };
}

export class OpsControlStore {
  constructor(db) {
    if (!db || typeof db.prepare !== "function") {
      throw new Error("ops_control_store_not_configured");
    }
    this.db = db;
  }

  static fromEnv(env) {
    return new OpsControlStore(env?.[DB_BINDING_NAME]);
  }

  async putSession(session) {
    const sessionId = requireText(session?.sessionId, "session_id");
    const leagueId = requireText(session?.leagueId, "league_id");
    const discordUserId = requireText(session?.actor?.discordUserId, "discord_user_id");
    const tmidNumber =
      session?.actor?.tmidNumber == null
        ? null
        : requireInteger(session.actor.tmidNumber, "tmid_number");
    const tmAccountId = optionalText(session?.actor?.tmAccountId);
    const source = requireText(session?.source, "source");
    const scopesJson = encodeJson(session?.scopes ?? [], "scopes");
    const issuedAt = requireInteger(session?.issuedAt, "issued_at");
    const lastActivityAt = requireInteger(session?.lastActivityAt, "last_activity_at");
    const expiresAt = requireInteger(session?.expiresAt, "expires_at");
    const now = Math.floor(Date.now() / 1000);

    await this.db
      .prepare(
        `INSERT INTO ops_sessions (
          session_id, league_id, discord_user_id, tmid_number, tm_account_id,
          source, scopes_json, issued_at, last_activity_at, expires_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          league_id = excluded.league_id,
          discord_user_id = excluded.discord_user_id,
          tmid_number = excluded.tmid_number,
          tm_account_id = excluded.tm_account_id,
          source = excluded.source,
          scopes_json = excluded.scopes_json,
          last_activity_at = excluded.last_activity_at,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at`,
      )
      .bind(
        sessionId,
        leagueId,
        discordUserId,
        tmidNumber,
        tmAccountId,
        source,
        scopesJson,
        issuedAt,
        lastActivityAt,
        expiresAt,
        now,
        now,
      )
      .run();
  }

  async getSession(sessionId) {
    const id = requireText(sessionId, "session_id");
    const row = await this.db
      .prepare(
        `SELECT
          session_id, league_id, discord_user_id, tmid_number, tm_account_id, source, scopes_json,
          issued_at, last_activity_at, expires_at, revoked_at,
          revoked_by_discord_user_id, revoke_reason
        FROM ops_sessions
        WHERE session_id = ?`,
      )
      .bind(id)
      .first();

    if (!row) return null;

    let scopes;
    try {
      scopes = JSON.parse(row.scopes_json);
    } catch {
      throw new Error("ops_control_store_corrupt_scopes");
    }

    return {
      sessionId: row.session_id,
      leagueId: row.league_id,
      actor: {
        discordUserId: row.discord_user_id,
        tmidNumber: row.tmid_number == null ? null : Number(row.tmid_number),
        tmid: row.tmid_number == null ? "" : `TM${Number(row.tmid_number)}`,
        tmAccountId: row.tm_account_id ?? "",
      },
      source: row.source,
      scopes,
      issuedAt: row.issued_at,
      lastActivityAt: row.last_activity_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at ?? null,
      revokedByDiscordUserId: row.revoked_by_discord_user_id ?? null,
      revokeReason: row.revoke_reason ?? null,
    };
  }

  async revokeSession({ sessionId, revokedAt, revokedByDiscordUserId, reason }) {
    const id = requireText(sessionId, "session_id");
    const at = requireInteger(revokedAt, "revoked_at");
    const actor = requireText(revokedByDiscordUserId, "revoked_by_discord_user_id");
    const revokeReason = requireText(reason, "revoke_reason");
    const now = Math.floor(Date.now() / 1000);

    const result = await this.db
      .prepare(
        `UPDATE ops_sessions
         SET revoked_at = ?, revoked_by_discord_user_id = ?, revoke_reason = ?, updated_at = ?
         WHERE session_id = ? AND revoked_at IS NULL`,
      )
      .bind(at, actor, revokeReason, now, id)
      .run();

    return Number(result?.meta?.changes ?? 0) > 0;
  }

  async appendAuditEvent(event) {
    const eventId = requireText(event?.eventId, "event_id");
    const leagueId = requireText(event?.leagueId, "league_id");
    const eventType = requireText(event?.eventType, "event_type");
    const eventAt = requireInteger(event?.eventAt, "event_at");
    const createdAt = Math.floor(Date.now() / 1000);

    await this.db
      .prepare(
        `INSERT INTO ops_audit_events (
          event_id, league_id, session_id, operation_id, event_type, event_at,
          actor_discord_user_id, actor_tmid_number, actor_tm_account_id,
          source, scopes_json, provider, provider_account_id, club_id,
          request_json, result_json, failure_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        eventId,
        leagueId,
        optionalText(event?.sessionId),
        optionalText(event?.operationId),
        eventType,
        eventAt,
        optionalText(event?.actor?.discordUserId),
        event?.actor?.tmidNumber == null
          ? null
          : requireInteger(event.actor.tmidNumber, "actor_tmid_number"),
        optionalText(event?.actor?.tmAccountId),
        optionalText(event?.source),
        event?.scopes == null ? null : encodeJson(event.scopes, "scopes"),
        optionalText(event?.provider?.provider),
        optionalText(event?.provider?.providerAccountId),
        optionalText(event?.provider?.clubId),
        event?.request == null ? null : encodeJson(event.request, "request"),
        event?.result == null ? null : encodeJson(event.result, "result"),
        event?.failure == null ? null : encodeJson(event.failure, "failure"),
        createdAt,
      )
      .run();
  }

  async claimIdempotency(operation) {
    const leagueId = requireText(operation?.leagueId, "league_id");
    const idempotencyKey = requireText(operation?.idempotencyKey, "idempotency_key");
    const operationType = requireText(operation?.operationType, "operation_type");
    const operationId = requireText(operation?.operationId, "operation_id");
    const requestHash = requireText(operation?.requestHash, "request_hash");
    const now = Math.floor(Date.now() / 1000);

    await this.db
      .prepare(
        `INSERT OR IGNORE INTO ops_idempotency (
          league_id, idempotency_key, operation_type, operation_id, request_hash,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(
        leagueId,
        idempotencyKey,
        operationType,
        operationId,
        requestHash,
        now,
        now,
      )
      .run();

    const existing = await this.db
      .prepare(
        `SELECT league_id, idempotency_key, operation_type, operation_id,
                request_hash, status, result_json, created_at, updated_at
         FROM ops_idempotency
         WHERE league_id = ? AND idempotency_key = ?`,
      )
      .bind(leagueId, idempotencyKey)
      .first();

    if (!existing) throw new Error("idempotency_claim_failed");

    return {
      leagueId: existing.league_id,
      idempotencyKey: existing.idempotency_key,
      operationType: existing.operation_type,
      operationId: existing.operation_id,
      requestHash: existing.request_hash,
      status: existing.status,
      result: existing.result_json ? JSON.parse(existing.result_json) : null,
      createdAt: existing.created_at,
      updatedAt: existing.updated_at,
      matchesRequest:
        existing.operation_type === operationType && existing.request_hash === requestHash,
    };
  }

  async updateIdempotencyResult({ leagueId, idempotencyKey, status, result = null }) {
    const normalizedLeagueId = requireText(leagueId, "league_id");
    const normalizedKey = requireText(idempotencyKey, "idempotency_key");
    const normalizedStatus = requireText(status, "status");
    if (!new Set(["pending", "running", "succeeded", "failed"]).has(normalizedStatus)) {
      throw new Error("invalid_idempotency_status");
    }

    const now = Math.floor(Date.now() / 1000);
    const encodedResult = result == null ? null : encodeJson(result, "result");
    await this.db
      .prepare(
        `UPDATE ops_idempotency
         SET status = ?, result_json = ?, updated_at = ?
         WHERE league_id = ? AND idempotency_key = ?`,
      )
      .bind(normalizedStatus, encodedResult, now, normalizedLeagueId, normalizedKey)
      .run();
  }
}
