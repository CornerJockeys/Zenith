-- Opt-in result lifecycle notification delivery only; no competitive state changes.
CREATE TABLE match_result_notices(
 league_id TEXT NOT NULL,match_id TEXT NOT NULL,notice_key TEXT NOT NULL,
 event_id INTEGER NOT NULL,correction_revision INTEGER NOT NULL,result_revision INTEGER NOT NULL,
 withdrawn INTEGER NOT NULL CHECK(withdrawn IN(0,1)),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','sending','sent','skipped','failed','uncertain')),
 attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL,lease_token TEXT,lease_until INTEGER,
 last_error TEXT,created_at INTEGER NOT NULL,completed_at INTEGER,
 PRIMARY KEY(league_id,notice_key),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id)
);
CREATE INDEX match_result_notices_due ON match_result_notices(league_id,state,next_attempt_at,lease_until);
