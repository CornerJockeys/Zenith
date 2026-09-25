CREATE TABLE IF NOT EXISTS ticket_sequences (
  league_id TEXT PRIMARY KEY,
  next_ticket_number INTEGER NOT NULL DEFAULT 1 CHECK (next_ticket_number >= 1)
);

CREATE TABLE IF NOT EXISTS tickets (
  league_id TEXT NOT NULL,
  ticket_number INTEGER NOT NULL CHECK (ticket_number >= 1),
  discord_guild_id TEXT NOT NULL,
  opener_discord_user_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  parent_channel_id TEXT NOT NULL,
  thread_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('creating', 'open', 'closed', 'failed')),
  created_at INTEGER NOT NULL,
  opened_at INTEGER,
  closed_at INTEGER,
  closed_by_discord_user_id TEXT,
  transcript_channel_id TEXT,
  transcript_message_id TEXT,
  transcript_url TEXT,
  failure_reason TEXT,
  PRIMARY KEY (league_id, ticket_number),
  UNIQUE (league_id, thread_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_one_active_per_opener
  ON tickets (league_id, opener_discord_user_id)
  WHERE status IN ('creating', 'open');

CREATE INDEX IF NOT EXISTS idx_tickets_status_created
  ON tickets (league_id, status, created_at);

CREATE INDEX IF NOT EXISTS idx_tickets_thread
  ON tickets (league_id, thread_id);
