CREATE TABLE recorder_pairings (
 league_id TEXT NOT NULL, pairing_id TEXT NOT NULL,
 secret_hash TEXT NOT NULL, user_code TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 approved_discord_id TEXT, approved_at INTEGER, consumed_at INTEGER,
 PRIMARY KEY(league_id,pairing_id),
 UNIQUE(league_id,user_code)
);
CREATE INDEX idx_recorder_pairing_expiry ON recorder_pairings(expires_at);
