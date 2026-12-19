-- Additive migration: existing Discord evidence and parsed rows remain readable.
-- No hash uniqueness: identical bytes from different receipts must be retained.
ALTER TABLE match_replay_submissions ADD COLUMN raw_object_key TEXT;
ALTER TABLE match_replay_submissions ADD COLUMN raw_byte_length INTEGER CHECK(raw_byte_length >= 0);
