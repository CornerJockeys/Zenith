-- Preserve legacy admissions without inferring competitive approval.
ALTER TABLE applications ADD COLUMN season_id TEXT;
DROP INDEX IF EXISTS idx_applications_one_open;
CREATE UNIQUE INDEX idx_applications_one_open_legacy
  ON applications (league_id, discord_user_id)
  WHERE season_id IS NULL AND status IN ('draft','submitted','under_review','changes_requested');
CREATE UNIQUE INDEX idx_applications_one_open_season
  ON applications (league_id, discord_user_id, season_id)
  WHERE season_id IS NOT NULL AND status IN ('draft','submitted','under_review','changes_requested');
CREATE INDEX idx_applications_season_history
  ON applications (league_id, discord_user_id, season_id, created_at);
