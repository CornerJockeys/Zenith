-- Retain existing assignments for audit/role display; never infer a captain's tier.
ALTER TABLE franchise_staff_assignments ADD COLUMN captain_season_id TEXT;
ALTER TABLE franchise_staff_assignments ADD COLUMN captain_division TEXT
  CHECK (
    (captain_season_id IS NULL AND captain_division IS NULL) OR
    (position='captain' AND captain_season_id IS NOT NULL AND captain_division IS NOT NULL
      AND length(captain_season_id) BETWEEN 1 AND 96 AND length(captain_division) BETWEEN 1 AND 80)
  );
DROP INDEX idx_franchise_staff_unique_active;
CREATE UNIQUE INDEX idx_franchise_staff_unique_active
  ON franchise_staff_assignments (league_id,franchise_key,tmid_number,position)
  WHERE status='active' AND captain_season_id IS NULL;
-- One active captain for each franchise, season and competition tier.
CREATE UNIQUE INDEX idx_franchise_captain_active_tier
  ON franchise_staff_assignments(league_id,franchise_key,captain_season_id,captain_division)
  WHERE status='active' AND position='captain' AND captain_season_id IS NOT NULL;
CREATE TRIGGER franchise_captain_season_insert
BEFORE INSERT ON franchise_staff_assignments
WHEN NEW.captain_season_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'captain_season_unavailable')
  WHERE NOT EXISTS (SELECT 1 FROM seasons WHERE league_id=NEW.league_id
    AND season_id=NEW.captain_season_id AND status IN ('planned','registration','active'));
END;
CREATE TRIGGER franchise_captain_scope_immutable
BEFORE UPDATE OF captain_season_id,captain_division,position,franchise_key,league_id,tmid_number ON franchise_staff_assignments
WHEN OLD.captain_season_id IS NOT NEW.captain_season_id OR OLD.captain_division IS NOT NEW.captain_division
 OR OLD.position IS NOT NEW.position OR OLD.franchise_key IS NOT NEW.franchise_key
 OR OLD.league_id IS NOT NEW.league_id OR OLD.tmid_number IS NOT NEW.tmid_number
BEGIN
  SELECT RAISE(ABORT,'franchise_assignment_scope_immutable');
END;
