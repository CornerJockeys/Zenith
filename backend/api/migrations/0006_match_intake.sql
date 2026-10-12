-- Match-day readiness, bilateral NCP decisions, and independent submission receipts.
-- Existing matches.status remains the scheduling state; a processed NCP is a
-- separately recorded match outcome, not a fabricated played match.

CREATE TABLE IF NOT EXISTS match_checkin_prompts (
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  schedule_version INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  prompted_at INTEGER NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending','sent','skipped','failed')),
  PRIMARY KEY (league_id, match_id, schedule_version),
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id)
);

CREATE TABLE IF NOT EXISTS match_play_confirmations (
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  schedule_version INTEGER NOT NULL,
  team_key TEXT NOT NULL,
  actor_tmid_number INTEGER NOT NULL,
  response TEXT NOT NULL CHECK (response IN ('played','not_played')),
  responded_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, match_id, schedule_version, team_key),
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id),
  FOREIGN KEY (league_id, actor_tmid_number)
    REFERENCES player_records(league_id, tmid_number)
);

CREATE TABLE IF NOT EXISTS match_ncp_cases (
  case_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  schedule_version INTEGER NOT NULL,
  penalized_team_key TEXT NOT NULL,
  initiating_team_key TEXT NOT NULL,
  initiated_by_tmid_number INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processed','rejected','cancelled')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id),
  FOREIGN KEY (league_id, initiated_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(reason) BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_match_ncp_one_pending
  ON match_ncp_cases (league_id, match_id)
  WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS idx_match_ncp_one_processed
  ON match_ncp_cases (league_id, match_id)
  WHERE status = 'processed';

CREATE TABLE IF NOT EXISTS match_ncp_votes (
  case_id TEXT NOT NULL,
  league_id TEXT NOT NULL,
  team_key TEXT NOT NULL,
  actor_tmid_number INTEGER NOT NULL,
  response TEXT NOT NULL CHECK (response IN ('accepted','rejected')),
  responded_at INTEGER NOT NULL,
  PRIMARY KEY (case_id, team_key),
  FOREIGN KEY (case_id) REFERENCES match_ncp_cases(case_id),
  FOREIGN KEY (league_id, actor_tmid_number)
    REFERENCES player_records(league_id, tmid_number)
);

-- Future standings/stats/usage adapters consume these durable decisions.
-- No speculative penalty math is performed by the match-intake service.
CREATE TABLE IF NOT EXISTS match_outcome_events (
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  outcome_type TEXT NOT NULL CHECK (outcome_type IN ('ncp')),
  source_id TEXT NOT NULL,
  penalized_team_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, match_id),
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id)
);

-- All uploads are retained, including byte-identical ones. This table does
-- not have a UNIQUE constraint on hash, source, or team.
CREATE TABLE IF NOT EXISTS match_submission_receipts (
  receipt_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  team_key TEXT NOT NULL,
  actor_tmid_number INTEGER,
  source TEXT NOT NULL CHECK (source IN ('manual','plugin','development')),
  sha256 TEXT NOT NULL,
  raw_object_key TEXT NOT NULL,
  parse_state TEXT NOT NULL DEFAULT 'pending'
    CHECK (parse_state IN ('pending','parsed','failed')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id),
  FOREIGN KEY (league_id, actor_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(sha256) = 64),
  CHECK (length(raw_object_key) > 0)
);
CREATE INDEX IF NOT EXISTS idx_match_submission_receipts
  ON match_submission_receipts (league_id, match_id, team_key, created_at);

-- Expected room state always exists independently of whether an in-game
-- plugin can observe Nadeo's activity identifier.
CREATE TABLE IF NOT EXISTS match_room_assignments (
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  room_plan_id TEXT,
  provider TEXT,
  club_id INTEGER,
  activity_id TEXT,
  internal_room_id TEXT,
  expected_server_login TEXT,
  expected_room_name TEXT,
  join_link TEXT,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','provisioning','ready','failed','closed')),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, match_id),
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id)
);
