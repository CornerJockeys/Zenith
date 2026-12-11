-- Private registration alerts are separate from operational/public routing.
-- Only new transitions after this migration enqueue; no historical backfill.
CREATE TABLE season_registration_notices (
  notice_id INTEGER PRIMARY KEY AUTOINCREMENT,
  league_id TEXT NOT NULL,
  application_id TEXT NOT NULL,
  queued_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN
    ('pending','retry','sending','sent','failed','uncertain','skipped')),
  next_attempt_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  attempt_token TEXT,
  attempted_at INTEGER,
  completed_at INTEGER,
  route_scope TEXT,
  message_id TEXT,
  last_error TEXT
);
CREATE INDEX idx_season_registration_notice_due
  ON season_registration_notices(league_id,state,next_attempt_at,notice_id);
CREATE INDEX idx_season_registration_notice_application
  ON season_registration_notices(league_id,application_id,notice_id);
CREATE TRIGGER queue_season_registration_notice
AFTER UPDATE OF status ON applications
WHEN NEW.season_id IS NOT NULL AND NEW.status='submitted'
  AND OLD.status IN ('draft','changes_requested')
  AND NEW.age_years >= 16 AND NEW.tm_account_id IS NOT NULL
  AND NEW.submitted_at IS NOT NULL
BEGIN
  INSERT INTO season_registration_notices
    (league_id,application_id,queued_at,next_attempt_at)
  VALUES (NEW.league_id,NEW.application_id,NEW.submitted_at,NEW.submitted_at);
END;
