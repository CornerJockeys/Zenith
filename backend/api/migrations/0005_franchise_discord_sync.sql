ALTER TABLE franchises
  ADD COLUMN discord_role_id TEXT;

CREATE TABLE IF NOT EXISTS franchise_discord_sync_state (
  league_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  franchise_key TEXT,
  base_name TEXT NOT NULL,
  base_was_nickname INTEGER NOT NULL DEFAULT 0
    CHECK (base_was_nickname IN (0, 1)),
  applied_nickname TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, guild_id, tmid_number),
  FOREIGN KEY (league_id, tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, franchise_key)
    REFERENCES franchises(league_id, franchise_key),
  CHECK (length(league_id) > 0),
  CHECK (length(guild_id) > 0),
  CHECK (length(base_name) > 0)
);

CREATE INDEX IF NOT EXISTS idx_franchise_discord_role
  ON franchises (league_id, discord_role_id);

CREATE INDEX IF NOT EXISTS idx_franchise_discord_state_team
  ON franchise_discord_sync_state (league_id, franchise_key, updated_at);
