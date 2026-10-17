-- Store submission receipts and evidence pointers, not replay blobs.
-- Both opposing franchises must submit independently before normal auto-verification.
CREATE TABLE IF NOT EXISTS match_replay_submissions (
  submission_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('manual', 'recorder')),
  submitting_discord_id TEXT,
  submitting_franchise_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  content_sha256 TEXT,
  original_discord_guild_id TEXT,
  original_discord_channel_id TEXT,
  original_discord_message_id TEXT,
  original_discord_attachment_id TEXT,
  dump_discord_guild_id TEXT,
  dump_discord_channel_id TEXT,
  dump_discord_message_id TEXT,
  dump_discord_attachment_id TEXT,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK(status IN ('received', 'archived', 'parsing', 'parsed', 'review', 'failed')),
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(league_id, match_id) REFERENCES matches(league_id, match_id),
  CHECK(length(submitting_franchise_key)>0),
  CHECK(length(original_filename)>0)
);
CREATE INDEX IF NOT EXISTS idx_match_replay_submissions_match
  ON match_replay_submissions(league_id, match_id, created_at);
CREATE INDEX IF NOT EXISTS idx_match_replay_submissions_team
  ON match_replay_submissions(league_id, match_id, submitting_franchise_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_match_replay_submissions_dump_message
  ON match_replay_submissions(dump_discord_channel_id, dump_discord_message_id, dump_discord_attachment_id)
  WHERE dump_discord_message_id IS NOT NULL;
