-- Canonical scrim identity is assigned by a trusted session coordinator, not an upload.
CREATE TABLE scrim_intake_sessions (
 league_id TEXT NOT NULL, scrim_id TEXT NOT NULL, season_id TEXT NOT NULL,
 queue_key TEXT NOT NULL, policy TEXT NOT NULL CHECK(policy IN ('competitive','casual','development')),
 status TEXT NOT NULL DEFAULT 'collecting' CHECK(status IN ('collecting','closed','cancelled')),
 created_at INTEGER NOT NULL, closed_at INTEGER,
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id)
);
CREATE TABLE scrim_intake_participants (
 league_id TEXT NOT NULL, scrim_id TEXT NOT NULL, tmid_number INTEGER NOT NULL,
 PRIMARY KEY(league_id,scrim_id,tmid_number),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE scrim_recording_receipts (
 receipt_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, scrim_id TEXT NOT NULL,
 tmid_number INTEGER NOT NULL, upload_uuid TEXT NOT NULL,
 raw_object_key TEXT NOT NULL, raw_sha256 TEXT NOT NULL CHECK(length(raw_sha256)=64),
 raw_byte_length INTEGER NOT NULL CHECK(raw_byte_length>0),
 parsed_object_key TEXT, parsed_sha256 TEXT,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','parsed','review')),
 received_at INTEGER NOT NULL, archived_at INTEGER,
 UNIQUE(league_id,tmid_number,upload_uuid),
 FOREIGN KEY(league_id,scrim_id,tmid_number) REFERENCES scrim_intake_participants(league_id,scrim_id,tmid_number)
);
CREATE INDEX idx_scrim_receipts_pending ON scrim_recording_receipts(league_id,received_at,receipt_id) WHERE status='pending' AND archived_at IS NOT NULL;
-- One canonical accepted result per scrim. Separate future atomic rating application gate.
CREATE TABLE scrim_accepted_results (
 league_id TEXT NOT NULL, scrim_id TEXT NOT NULL,
 result_object_key TEXT NOT NULL, result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 verified_at INTEGER NOT NULL, rating_applied_at INTEGER,
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id)
);
