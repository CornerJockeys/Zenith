ALTER TABLE match_completion_observations ADD COLUMN window_seconds INTEGER NOT NULL DEFAULT 300 CHECK(window_seconds>=0);
CREATE TABLE match_completion_history (
 league_id TEXT NOT NULL, match_id TEXT NOT NULL, revision INTEGER NOT NULL,
 completed_at INTEGER NOT NULL, source TEXT NOT NULL, window_seconds INTEGER NOT NULL,
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL, recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,revision),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
