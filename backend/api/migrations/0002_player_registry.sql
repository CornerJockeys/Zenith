PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS player_tmid_sequences (
  league_id TEXT PRIMARY KEY,
  next_tmid_number INTEGER NOT NULL DEFAULT 1,
  CHECK (length(league_id) > 0),
  CHECK (next_tmid_number >= 1)
);

CREATE TABLE IF NOT EXISTS player_records (
  league_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  discord_user_id TEXT NOT NULL,
  discord_name TEXT NOT NULL,
  tm_name TEXT NOT NULL,
  tmio_url TEXT NOT NULL,
  tm_account_id TEXT NOT NULL,
  created_by_discord_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, tmid_number),
  UNIQUE (league_id, discord_user_id),
  UNIQUE (league_id, tm_account_id),
  CHECK (length(league_id) > 0),
  CHECK (tmid_number >= 1),
  CHECK (length(discord_user_id) > 0),
  CHECK (length(discord_name) > 0),
  CHECK (length(tm_name) > 0),
  CHECK (length(tmio_url) > 0),
  CHECK (length(tm_account_id) > 0),
  CHECK (length(created_by_discord_user_id) > 0),
  CHECK (created_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_player_records_discord
  ON player_records (league_id, discord_user_id);
CREATE INDEX IF NOT EXISTS idx_player_records_account
  ON player_records (league_id, tm_account_id);
CREATE INDEX IF NOT EXISTS idx_player_records_tm_name
  ON player_records (league_id, tm_name);
