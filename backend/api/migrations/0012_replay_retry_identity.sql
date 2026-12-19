-- Existing submissions keep their distinct identities; only new transport retries are deduplicated.
ALTER TABLE match_replay_submissions ADD COLUMN retry_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_match_replay_retry_identity
 ON match_replay_submissions(league_id,source,submitting_discord_id,retry_key)
 WHERE retry_key IS NOT NULL;
