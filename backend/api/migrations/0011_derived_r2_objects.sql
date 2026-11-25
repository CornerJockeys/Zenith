-- Keep legacy NOT NULL JSON columns for compatibility; new rows hold '{}' and explicit R2 pointers.
ALTER TABLE match_replay_parsed ADD COLUMN parsed_object_key TEXT;
ALTER TABLE match_replay_parsed ADD COLUMN parsed_sha256 TEXT;
ALTER TABLE match_publications ADD COLUMN result_object_key TEXT;
ALTER TABLE match_publications ADD COLUMN result_sha256 TEXT;
