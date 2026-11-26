-- Protect unpublished played fixtures as well as scheduled fixtures against
-- concurrent moderation issuance/release during publication.
DROP TRIGGER competition_suspension_generation;
DROP TRIGGER competition_suspension_release_generation;
CREATE TRIGGER competition_suspension_generation AFTER INSERT ON competition_suspensions BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND status IN('scheduled','played') AND scheduled_start_at>=NEW.starts_at AND (NEW.ends_at IS NULL OR scheduled_start_at<NEW.ends_at) AND NEW.scope IN('official','both') AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=matches.league_id AND p.match_id=matches.match_id);
END;
CREATE TRIGGER competition_suspension_release_generation AFTER INSERT ON competition_suspension_releases BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND status IN('scheduled','played') AND scheduled_start_at>=NEW.released_at AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=matches.league_id AND p.match_id=matches.match_id) AND EXISTS(SELECT 1 FROM competition_suspensions s WHERE s.league_id=NEW.league_id AND s.suspension_id=NEW.suspension_id AND s.scope IN('official','both'));
END;
