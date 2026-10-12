PRAGMA foreign_keys = ON;

ALTER TABLE player_records ADD COLUMN membership_status TEXT NOT NULL DEFAULT 'active'
  CHECK (membership_status IN ('active', 'inactive', 'departed', 'banned'));


CREATE TABLE IF NOT EXISTS seasons (
  league_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planned', 'registration', 'active', 'closed', 'archived')),
  starts_at INTEGER,
  ends_at INTEGER,
  registration_opens_at INTEGER,
  registration_closes_at INTEGER,
  created_by_tmid_number INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, season_id),
  FOREIGN KEY (league_id, created_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(season_id) > 0),
  CHECK (length(name) > 0),
  CHECK (created_at <= updated_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_seasons_one_active
  ON seasons (league_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_seasons_status
  ON seasons (league_id, status, updated_at);

CREATE TABLE IF NOT EXISTS league_maps (
  league_id TEXT NOT NULL,
  map_id TEXT NOT NULL,
  map_uid TEXT,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'retired')),
  created_by_tmid_number INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, map_id),
  UNIQUE (league_id, map_uid),
  FOREIGN KEY (league_id, created_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(map_id) > 0),
  CHECK (length(name) > 0),
  CHECK (created_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_league_maps_status
  ON league_maps (league_id, status, name);

CREATE TABLE IF NOT EXISTS season_maps (
  league_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  map_id TEXT NOT NULL,
  round_key TEXT NOT NULL DEFAULT '',
  slot_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  assigned_by_tmid_number INTEGER NOT NULL,
  assigned_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, season_id, map_id, round_key),
  FOREIGN KEY (league_id, season_id) REFERENCES seasons(league_id, season_id),
  FOREIGN KEY (league_id, map_id) REFERENCES league_maps(league_id, map_id),
  FOREIGN KEY (league_id, assigned_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (slot_order >= 0),
  CHECK (assigned_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_season_maps_round
  ON season_maps (league_id, season_id, round_key, slot_order);

CREATE TABLE IF NOT EXISTS league_settings (
  league_id TEXT NOT NULL,
  setting_key TEXT NOT NULL,
  setting_json TEXT NOT NULL,
  updated_by_tmid_number INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, setting_key),
  FOREIGN KEY (league_id, updated_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(setting_key) > 0),
  CHECK (length(setting_json) > 0)
);

CREATE TABLE IF NOT EXISTS league_labels (
  league_id TEXT NOT NULL,
  label_key TEXT NOT NULL,
  label_value TEXT NOT NULL,
  updated_by_tmid_number INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, label_key),
  FOREIGN KEY (league_id, updated_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(label_key) > 0),
  CHECK (length(label_value) > 0)
);

CREATE TABLE IF NOT EXISTS application_questions (
  league_id TEXT NOT NULL,
  question_key TEXT NOT NULL,
  prompt TEXT NOT NULL,
  input_type TEXT NOT NULL DEFAULT 'text'
    CHECK (input_type IN ('text', 'textarea', 'number', 'yes_no')),
  required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  display_order INTEGER NOT NULL DEFAULT 0,
  updated_by_tmid_number INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, question_key),
  FOREIGN KEY (league_id, updated_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(question_key) > 0),
  CHECK (length(prompt) > 0),
  CHECK (display_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_application_questions_active
  ON application_questions (league_id, enabled, display_order, question_key);

CREATE TABLE IF NOT EXISTS applications (
  application_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  discord_name TEXT,
  tmio_link TEXT,
  tm_account_id TEXT,
  tm_name TEXT,
  age_years INTEGER,
  answers_json TEXT,
  question_schema_json TEXT,
  status TEXT NOT NULL CHECK (
    status IN (
      'draft',
      'submitted',
      'under_review',
      'changes_requested',
      'accepted',
      'declined',
      'withdrawn'
    )
  ),
  submitted_at INTEGER,
  accepted_tmid_number INTEGER,
  reviewed_by_tmid_number INTEGER,
  reviewed_at INTEGER,
  review_note TEXT,
  eligibility_hold_until INTEGER,
  automatic_decision_at INTEGER,
  sensitive_purge_after INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (length(application_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (length(discord_user_id) > 0),
  CHECK (age_years IS NULL OR (age_years >= 0 AND age_years <= 120)),
  FOREIGN KEY (league_id, accepted_tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, reviewed_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (created_at <= updated_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_one_open
  ON applications (league_id, discord_user_id)
  WHERE status IN ('draft', 'submitted', 'under_review', 'changes_requested');

CREATE INDEX IF NOT EXISTS idx_applications_review_queue
  ON applications (league_id, status, submitted_at);

CREATE TABLE IF NOT EXISTS season_registrations (
  league_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn')),
  registered_at INTEGER NOT NULL,
  withdrawn_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, season_id, tmid_number),
  FOREIGN KEY (league_id, season_id) REFERENCES seasons(league_id, season_id),
  FOREIGN KEY (league_id, tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (registered_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_season_registrations_status
  ON season_registrations (league_id, season_id, status, registered_at);

CREATE TABLE IF NOT EXISTS staff_departments (
  league_id TEXT NOT NULL,
  department_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  discord_role_id TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  created_by_tmid_number INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, department_key),
  FOREIGN KEY (league_id, created_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(department_key) > 0),
  CHECK (length(display_name) > 0),
  CHECK (discord_role_id IS NULL OR length(discord_role_id) > 0),
  CHECK (created_at <= updated_at)
);

CREATE TABLE IF NOT EXISTS staff_assignments (
  assignment_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  department TEXT NOT NULL,
  position TEXT NOT NULL CHECK (position IN ('member', 'lead', 'head')),
  is_2ic INTEGER NOT NULL DEFAULT 0 CHECK (is_2ic IN (0, 1)),
  scope_type TEXT NOT NULL DEFAULT 'league' CHECK (scope_type IN ('league', 'franchise', 'division')),
  scope_key TEXT,
  is_temporary INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended', 'revoked')),
  granted_by_tmid_number INTEGER NOT NULL,
  reviewed_by_tmid_number INTEGER,
  reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (length(assignment_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (tmid_number >= 1),
  CHECK (length(department) > 0),
  CHECK (NOT is_2ic OR position = 'lead'),
  CHECK (scope_type = 'league' OR length(scope_key) > 0),
  CHECK (NOT is_temporary OR ends_at IS NOT NULL),
  FOREIGN KEY (league_id, tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, department) REFERENCES staff_departments(league_id, department_key),
  FOREIGN KEY (league_id, granted_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, reviewed_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (created_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_staff_assignments_actor
  ON staff_assignments (league_id, tmid_number, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_assignments_unique_active
  ON staff_assignments (league_id, department, tmid_number)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_staff_assignments_department
  ON staff_assignments (league_id, department, position, status);

CREATE TABLE IF NOT EXISTS franchises (
  league_id TEXT NOT NULL,
  franchise_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  short_name TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  created_by_tmid_number INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, franchise_key),
  FOREIGN KEY (league_id, created_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (length(franchise_key) > 0),
  CHECK (length(display_name) > 0),
  CHECK (created_at <= updated_at)
);

CREATE TABLE IF NOT EXISTS franchise_staff_assignments (
  assignment_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  franchise_key TEXT NOT NULL,
  position TEXT NOT NULL CHECK (position IN ('captain', 'agm', 'gm')),
  is_temporary INTEGER NOT NULL DEFAULT 0 CHECK (is_temporary IN (0, 1)),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended', 'revoked')),
  granted_by_tmid_number INTEGER NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (length(assignment_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (tmid_number >= 1),
  CHECK (length(franchise_key) > 0),
  CHECK (NOT is_temporary OR ends_at IS NOT NULL),
  FOREIGN KEY (league_id, tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, franchise_key) REFERENCES franchises(league_id, franchise_key),
  FOREIGN KEY (league_id, granted_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (created_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_franchise_staff_actor
  ON franchise_staff_assignments (league_id, tmid_number, status);

CREATE INDEX IF NOT EXISTS idx_franchise_staff_team
  ON franchise_staff_assignments (league_id, franchise_key, position, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_franchise_staff_unique_active
  ON franchise_staff_assignments (league_id, franchise_key, tmid_number, position)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS league_admins (
  league_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  granted_by_tmid_number INTEGER NOT NULL,
  reason TEXT,
  granted_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by_tmid_number INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, tmid_number),
  FOREIGN KEY (league_id, tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, granted_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, revoked_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(league_id) > 0),
  CHECK (tmid_number >= 1),
  CHECK (granted_by_tmid_number >= 1),
  CHECK (granted_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_league_admins_status
  ON league_admins (league_id, status, updated_at);

CREATE TABLE IF NOT EXISTS staff_inbox_items (
  item_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('applications', 'scheduling', 'tickets', 'staffing', 'security', 'system')),
  owner_department TEXT NOT NULL,
  minimum_position TEXT NOT NULL DEFAULT 'member' CHECK (minimum_position IN ('member', 'lead', 'head')),
  urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('low', 'normal', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'claimed', 'waiting', 'escalated', 'resolved')),
  entity_type TEXT,
  entity_id TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  actions_json TEXT,
  claimed_by_tmid_number INTEGER,
  claimed_at INTEGER,
  waiting_reason TEXT,
  resolution_note TEXT,
  resolved_by_tmid_number INTEGER,
  resolved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (length(item_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (length(owner_department) > 0),
  CHECK (length(title) > 0),
  CHECK (length(summary) > 0),
  FOREIGN KEY (league_id, claimed_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, resolved_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (created_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_staff_inbox_queue
  ON staff_inbox_items (league_id, owner_department, status, urgency, created_at);

CREATE INDEX IF NOT EXISTS idx_staff_inbox_entity
  ON staff_inbox_items (league_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS season_roster_memberships (
  membership_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  franchise_key TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  role_key TEXT NOT NULL DEFAULT 'player',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'ended')),
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  assigned_by_tmid_number INTEGER NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (league_id, season_id)
    REFERENCES seasons(league_id, season_id),
  FOREIGN KEY (league_id, franchise_key)
    REFERENCES franchises(league_id, franchise_key),
  FOREIGN KEY (league_id, tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, assigned_by_tmid_number)
    REFERENCES player_records(league_id, tmid_number),
  CHECK (length(membership_id) > 0),
  CHECK (length(role_key) > 0),
  CHECK (tmid_number >= 1),
  CHECK (joined_at <= updated_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_roster_one_active_team_per_season
  ON season_roster_memberships (league_id, season_id, tmid_number)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_roster_franchise
  ON season_roster_memberships (
    league_id, season_id, franchise_key, status, joined_at
  );

CREATE TABLE IF NOT EXISTS matches (
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'regular',
  round_key TEXT NOT NULL,
  division TEXT,
  home_team_key TEXT NOT NULL,
  away_team_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unscheduled' CHECK (
    status IN ('unscheduled', 'proposal_open', 'scheduled', 'played', 'cancelled')
  ),
  scheduled_start_at INTEGER,
  scheduled_by_tmid_number INTEGER,
  schedule_version INTEGER NOT NULL DEFAULT 0 CHECK (schedule_version >= 0),
  schedule_commit_token TEXT,
  discord_thread_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (league_id, match_id),
  FOREIGN KEY (league_id, season_id) REFERENCES seasons(league_id, season_id),
  FOREIGN KEY (league_id, home_team_key) REFERENCES franchises(league_id, franchise_key),
  FOREIGN KEY (league_id, away_team_key) REFERENCES franchises(league_id, franchise_key),
  FOREIGN KEY (league_id, scheduled_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(match_id) > 0),
  CHECK (length(round_key) > 0),
  CHECK (length(home_team_key) > 0),
  CHECK (length(away_team_key) > 0),
  CHECK (home_team_key <> away_team_key),
  CHECK (created_at <= updated_at)
);

CREATE INDEX IF NOT EXISTS idx_matches_season_round
  ON matches (league_id, season_id, round_key, status);

CREATE INDEX IF NOT EXISTS idx_matches_schedule
  ON matches (league_id, season_id, scheduled_start_at);

CREATE TABLE IF NOT EXISTS match_schedule_proposals (
  proposal_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  proposed_start_at INTEGER NOT NULL,
  proposed_by_tmid_number INTEGER NOT NULL,
  proposer_team_key TEXT NOT NULL,
  base_schedule_version INTEGER NOT NULL DEFAULT 0 CHECK (base_schedule_version >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'accepted', 'rejected', 'cancelled', 'superseded')
  ),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by_tmid_number INTEGER,
  resolution_note TEXT,
  FOREIGN KEY (league_id, match_id) REFERENCES matches(league_id, match_id),
  FOREIGN KEY (league_id, proposed_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, resolved_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(proposal_id) > 0),
  CHECK (length(proposer_team_key) > 0)
);

CREATE INDEX IF NOT EXISTS idx_schedule_proposals_match
  ON match_schedule_proposals (league_id, match_id, status, created_at);

CREATE TABLE IF NOT EXISTS match_schedule_acknowledgements (
  league_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  team_key TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  response TEXT NOT NULL CHECK (response IN ('accepted', 'rejected')),
  responded_at INTEGER NOT NULL,
  PRIMARY KEY (proposal_id, team_key),
  FOREIGN KEY (proposal_id) REFERENCES match_schedule_proposals(proposal_id),
  FOREIGN KEY (league_id, tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(team_key) > 0),
  CHECK (tmid_number >= 1)
);

CREATE TABLE IF NOT EXISTS quarantine_cases (
  case_id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL,
  tmid_number INTEGER NOT NULL,
  discord_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'identity_verified', 'cleared', 'cancelled')),
  trigger_type TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'automated')),
  opened_by_tmid_number INTEGER NOT NULL,
  reason TEXT,
  opened_at INTEGER NOT NULL,
  identity_verified_at INTEGER,
  cleared_at INTEGER,
  cleared_by_tmid_number INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (league_id, tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, opened_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  FOREIGN KEY (league_id, cleared_by_tmid_number) REFERENCES player_records(league_id, tmid_number),
  CHECK (length(case_id) > 0),
  CHECK (length(league_id) > 0),
  CHECK (tmid_number >= 1),
  CHECK (length(discord_user_id) > 0),
  CHECK (created_at <= updated_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quarantine_one_open_case
  ON quarantine_cases (league_id, tmid_number)
  WHERE status IN ('open', 'identity_verified');

CREATE TABLE IF NOT EXISTS quarantine_recovery_attempts (
  attempt_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  matched INTEGER NOT NULL CHECK (matched IN (0, 1)),
  attempted_at INTEGER NOT NULL,
  FOREIGN KEY (case_id) REFERENCES quarantine_cases(case_id),
  CHECK (length(attempt_id) > 0)
);

CREATE INDEX IF NOT EXISTS idx_quarantine_attempts_case
  ON quarantine_recovery_attempts (case_id, attempted_at);


ALTER TABLE tickets ADD COLUMN opener_tmid_number INTEGER;
ALTER TABLE tickets ADD COLUMN closed_by_tmid_number INTEGER;
ALTER TABLE ops_audit_events ADD COLUMN actor_tmid_number INTEGER;
ALTER TABLE ops_sessions ADD COLUMN tmid_number INTEGER;

CREATE INDEX IF NOT EXISTS idx_tickets_opener_tmid
  ON tickets (league_id, opener_tmid_number, status);
CREATE INDEX IF NOT EXISTS idx_ops_audit_actor_tmid
  ON ops_audit_events (league_id, actor_tmid_number, event_at);

CREATE INDEX IF NOT EXISTS idx_ops_sessions_tmid
  ON ops_sessions (league_id, tmid_number, expires_at);
