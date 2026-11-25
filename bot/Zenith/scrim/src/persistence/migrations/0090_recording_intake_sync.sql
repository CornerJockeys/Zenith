CREATE TABLE IF NOT EXISTS scrim_recording_sync (
 scrim_id TEXT PRIMARY KEY REFERENCES scrim_sessions(id),
 season_id TEXT NOT NULL,
 policy TEXT NOT NULL CHECK(policy IN ('development','casual','competitive')),
 registered_at TIMESTAMPTZ,
 closed_at TIMESTAMPTZ,
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 last_error TEXT
);
CREATE INDEX IF NOT EXISTS scrim_recording_sync_due ON scrim_recording_sync(next_attempt_at);
