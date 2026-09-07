PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ops_sessions (
  session_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  tm_account_id TEXT,
  source TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by_discord_user_id TEXT,
  revoke_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (length(session_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (length(discord_user_id) > 0),
  CHECK (length(source) > 0),
  CHECK (issued_at <= last_activity_at),
  CHECK (last_activity_at <= expires_at),
  CHECK (
    (revoked_at IS NULL AND revoked_by_discord_user_id IS NULL AND revoke_reason IS NULL)
    OR revoked_at IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_ops_sessions_league_expiry
  ON ops_sessions (league_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_ops_sessions_actor
  ON ops_sessions (league_id, discord_user_id);
CREATE INDEX IF NOT EXISTS idx_ops_sessions_revoked
  ON ops_sessions (league_id, revoked_at);

CREATE TABLE IF NOT EXISTS ops_audit_events (
  event_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  session_id TEXT,
  operation_id TEXT,
  event_type TEXT NOT NULL,
  event_at INTEGER NOT NULL,
  actor_discord_user_id TEXT,
  actor_tm_account_id TEXT,
  source TEXT,
  scopes_json TEXT,
  provider TEXT,
  provider_account_id TEXT,
  club_id TEXT,
  request_json TEXT,
  result_json TEXT,
  failure_json TEXT,
  created_at INTEGER NOT NULL,
  CHECK (length(event_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (length(event_type) > 0),
  FOREIGN KEY (session_id) REFERENCES ops_sessions(session_id)
);

CREATE INDEX IF NOT EXISTS idx_ops_audit_league_time
  ON ops_audit_events (league_id, event_at);
CREATE INDEX IF NOT EXISTS idx_ops_audit_session_time
  ON ops_audit_events (session_id, event_at);
CREATE INDEX IF NOT EXISTS idx_ops_audit_operation_time
  ON ops_audit_events (operation_id, event_at);

CREATE TABLE IF NOT EXISTS ops_idempotency (
  league_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  result_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, idempotency_key),
  UNIQUE (operation_id),
  CHECK (length(league_id) > 0),
  CHECK (length(idempotency_key) > 0),
  CHECK (length(operation_type) > 0),
  CHECK (length(operation_id) > 0),
  CHECK (length(request_hash) > 0),
  CHECK (status IN ('pending', 'running', 'succeeded', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_ops_idempotency_operation
  ON ops_idempotency (league_id, operation_type, operation_id);
CREATE INDEX IF NOT EXISTS idx_ops_idempotency_status
  ON ops_idempotency (league_id, status, updated_at);
