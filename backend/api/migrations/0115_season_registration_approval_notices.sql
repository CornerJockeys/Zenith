-- Separate league-facing approval log, queued only on new accepted seasonal transitions.
-- No backfill and no change to the private applicant route.
ALTER TABLE season_registration_notices ADD COLUMN kind TEXT NOT NULL DEFAULT 'applicant'
  CHECK (kind IN ('applicant','approval'));
CREATE TRIGGER queue_season_registration_approval_notice
AFTER UPDATE OF status ON applications
WHEN NEW.season_id IS NOT NULL AND NEW.status='accepted'
  AND OLD.status='submitted' AND NEW.reviewed_at IS NOT NULL
BEGIN
  INSERT INTO season_registration_notices
    (league_id,application_id,queued_at,next_attempt_at,kind)
  VALUES (NEW.league_id,NEW.application_id,NEW.reviewed_at,NEW.reviewed_at,'approval');
END;
