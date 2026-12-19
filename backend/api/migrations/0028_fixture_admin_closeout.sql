CREATE TABLE fixture_import_batches (
 league_id TEXT NOT NULL,batch_id TEXT NOT NULL,content_hash TEXT NOT NULL,
 draft_ids_json TEXT NOT NULL,actor_tmid_number INTEGER NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,batch_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE fixture_admin_actions (
 action_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,match_id TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN('room','cancel')),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),before_json TEXT NOT NULL,after_json TEXT NOT NULL,created_at INTEGER NOT NULL,
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
ALTER TABLE matches ADD COLUMN fixture_admin_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_checkin_prompts ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_checkin_prompts ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_checkin_prompts ADD COLUMN lease_token TEXT;
ALTER TABLE match_checkin_prompts ADD COLUMN lease_until INTEGER;
CREATE INDEX idx_checkin_due_retry ON match_checkin_prompts(league_id,delivery_status,next_attempt_at);
