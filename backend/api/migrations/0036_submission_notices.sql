-- One request and one overdue notice per franchise and schedule version.
CREATE TABLE match_submission_notices (
 league_id TEXT NOT NULL, match_id TEXT NOT NULL, schedule_version INTEGER NOT NULL CHECK(schedule_version>=0),
 team_key TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('request','overdue')),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','sent','skipped','failed')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at INTEGER NOT NULL, lease_token TEXT, lease_until INTEGER,
 last_error TEXT, created_at INTEGER NOT NULL, completed_at INTEGER,
 PRIMARY KEY(league_id,match_id,schedule_version,team_key,kind),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,team_key) REFERENCES franchises(league_id,franchise_key)
);
CREATE INDEX idx_match_submission_notices_due ON match_submission_notices(league_id,next_attempt_at,match_id) WHERE state='pending';
