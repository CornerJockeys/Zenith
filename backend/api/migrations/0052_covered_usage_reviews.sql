-- Freeze the exact planned lineup reference for reviewed managed participation.
ALTER TABLE competition_usage_reviews ADD COLUMN lineup_revision INTEGER;
CREATE TRIGGER covered_usage_review_lineup_guard BEFORE INSERT ON competition_usage_reviews BEGIN
 SELECT CASE WHEN json_extract(NEW.allocation_json,'$.schema')='zenith.covered-slot-allocation.v1' AND json_extract(NEW.allocation_json,'$.kind')='played' AND (NEW.lineup_revision IS NULL OR NEW.lineup_revision IS NOT json_extract(NEW.allocation_json,'$.lineupRevision') OR NOT EXISTS(
 SELECT 1 FROM league_competition_events e JOIN competition_match_lineups l ON l.league_id=e.league_id AND l.match_id=e.match_id AND l.revision=NEW.lineup_revision WHERE e.event_id=NEW.event_id AND e.source_kind='publication' AND l.season_id=e.season_id AND l.division=e.fixture_division AND l.schedule_version=e.schedule_version AND l.scheduled_start_at=e.scheduled_start_at AND l.policy_revision=NEW.policy_revision AND l.roster_revision=NEW.roster_revision
 )) THEN RAISE(ABORT,'covered_usage_lineup_unconfirmed') END;
 SELECT CASE WHEN NEW.lineup_revision IS NOT NULL AND (json_extract(NEW.allocation_json,'$.schema') IS NOT 'zenith.covered-slot-allocation.v1' OR json_extract(NEW.allocation_json,'$.kind') IS NOT 'played') THEN RAISE(ABORT,'covered_usage_lineup_unconfirmed') END;
END;
