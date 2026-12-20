-- Preserve the existing durable schedule outbox while adding availability events.
ALTER TABLE schedule_notification_outbox RENAME TO schedule_notification_outbox_before_availability;
CREATE TABLE schedule_notification_outbox (
 event_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,match_id TEXT NOT NULL,
 schedule_version INTEGER NOT NULL CHECK(schedule_version>=0),
 kind TEXT NOT NULL CHECK(kind IN('proposed','rejected','committed','override','postponed','overdue','availability')),
 payload_json TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','sent','skipped','failed')),
 attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL,
 lease_token TEXT,lease_until INTEGER,last_error TEXT,created_at INTEGER NOT NULL,completed_at INTEGER,
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
INSERT INTO schedule_notification_outbox SELECT * FROM schedule_notification_outbox_before_availability;
DROP TABLE schedule_notification_outbox_before_availability;
CREATE INDEX idx_schedule_notice_due ON schedule_notification_outbox(league_id,state,next_attempt_at,lease_until);
CREATE UNIQUE INDEX idx_schedule_availability_action ON schedule_notification_outbox(league_id,json_extract(payload_json,'$.actionId')) WHERE kind='availability';
