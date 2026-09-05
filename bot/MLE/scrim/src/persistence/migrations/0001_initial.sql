CREATE TABLE IF NOT EXISTS queue_entries (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  queue_key TEXT NOT NULL,
  player_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL,
  left_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS queue_entries_one_active_player_per_queue
  ON queue_entries (league_id, queue_key, player_id)
  WHERE left_at IS NULL;

CREATE TABLE IF NOT EXISTS scrim_sessions (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  queue_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('forming', 'checkin', 'active', 'submitted', 'verified', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS scrim_sessions_league_status_idx
  ON scrim_sessions (league_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS scrim_participants (
  scrim_id TEXT NOT NULL REFERENCES scrim_sessions(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot > 0),
  checked_in_at TIMESTAMPTZ,
  joined_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scrim_id, player_id),
  UNIQUE (scrim_id, slot)
);

CREATE TABLE IF NOT EXISTS scrim_maps (
  scrim_id TEXT NOT NULL REFERENCES scrim_sessions(id) ON DELETE CASCADE,
  map_index INTEGER NOT NULL CHECK (map_index >= 0),
  map_uid TEXT,
  map_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'played', 'skipped')),
  PRIMARY KEY (scrim_id, map_index)
);

CREATE TABLE IF NOT EXISTS scrim_submissions (
  id TEXT PRIMARY KEY,
  scrim_id TEXT NOT NULL REFERENCES scrim_sessions(id) ON DELETE CASCADE,
  submitted_by_player_id TEXT,
  replay_reference TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
  verifier_reference TEXT,
  submitted_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS scrim_submissions_scrim_idx
  ON scrim_submissions (scrim_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS eligibility_ledger (
  id BIGSERIAL PRIMARY KEY,
  league_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  scrim_id TEXT REFERENCES scrim_sessions(id) ON DELETE SET NULL,
  points_delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'scrim',
  source_id TEXT,
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS eligibility_ledger_unique_source
  ON eligibility_ledger (league_id, player_id, source_type, source_id)
  WHERE source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS eligibility_ledger_player_idx
  ON eligibility_ledger (league_id, player_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS rating_events (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  scrim_id TEXT REFERENCES scrim_sessions(id) ON DELETE SET NULL,
  rating_system TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS rating_event_entries (
  rating_event_id TEXT NOT NULL REFERENCES rating_events(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  rating_before NUMERIC NOT NULL,
  rating_after NUMERIC NOT NULL,
  delta NUMERIC NOT NULL,
  PRIMARY KEY (rating_event_id, player_id)
);

CREATE INDEX IF NOT EXISTS rating_event_entries_player_idx
  ON rating_event_entries (player_id, rating_event_id);

CREATE TABLE IF NOT EXISTS event_outbox (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  aggregate_id TEXT,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

CREATE INDEX IF NOT EXISTS event_outbox_unpublished_idx
  ON event_outbox (occurred_at)
  WHERE published_at IS NULL;
