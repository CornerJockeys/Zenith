-- Lock immutable match-effective rule inputs independently of the current admin settings.
CREATE TABLE IF NOT EXISTS match_verification_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  snapshot_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by_tmid_number INTEGER,
  UNIQUE(league_id, match_id, version),
  FOREIGN KEY(league_id, match_id) REFERENCES matches(league_id, match_id),
  FOREIGN KEY(league_id, created_by_tmid_number) REFERENCES player_records(league_id, tmid_number)
);
CREATE INDEX IF NOT EXISTS idx_verification_snapshots_latest
  ON match_verification_snapshots(league_id, match_id, version DESC);
