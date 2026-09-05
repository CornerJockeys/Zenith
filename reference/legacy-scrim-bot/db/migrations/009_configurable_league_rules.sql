SET search_path TO trackmania, public;

-- League membership and queue eligibility are now validated against generated
-- league configuration in application code. The database should preserve the
-- configured value instead of encoding one league's division names.
ALTER TABLE players DROP CONSTRAINT IF EXISTS players_league_check;
ALTER TABLE scrims DROP CONSTRAINT IF EXISTS scrims_league_check;
ALTER TABLE elo_ratings DROP CONSTRAINT IF EXISTS elo_ratings_league_check;

-- Queue size is also league configuration. Keep the database-level invariant
-- that placements are positive without hardcoding the current four-player rule.
ALTER TABLE scrim_results DROP CONSTRAINT IF EXISTS scrim_results_final_position_check;
ALTER TABLE scrim_results DROP CONSTRAINT IF EXISTS scrim_results_final_position_positive;
ALTER TABLE scrim_results
  ADD CONSTRAINT scrim_results_final_position_positive CHECK (final_position >= 1);
