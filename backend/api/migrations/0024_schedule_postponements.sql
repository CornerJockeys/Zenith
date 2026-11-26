CREATE TABLE match_schedule_postponements (
 league_id TEXT NOT NULL, match_id TEXT NOT NULL, schedule_version INTEGER NOT NULL,
 previous_start_at INTEGER, window_starts_at INTEGER NOT NULL, window_ends_at INTEGER NOT NULL,
 deadline_at INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 actor_tmid_number INTEGER NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,schedule_version),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(window_starts_at<window_ends_at AND deadline_at<=window_ends_at)
);
CREATE INDEX idx_schedule_proposal_expiry ON match_schedule_proposals(league_id,status,proposed_start_at);
