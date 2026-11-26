-- New official sources can change prior-participation coverage. Conservatively
-- invalidate all unpublished scheduled match inputs in the same season.
CREATE TRIGGER competition_event_permission_generation AFTER INSERT ON league_competition_events
BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1
 WHERE league_id=NEW.league_id AND status='scheduled' AND match_id<>NEW.match_id AND (NEW.season_id IS NULL OR season_id=NEW.season_id);
END;
