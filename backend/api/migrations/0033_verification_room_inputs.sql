-- Track expected room changes for guarded snapshot confirmation and case revisions.
CREATE TRIGGER verification_room_insert AFTER INSERT ON match_room_assignments BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_room_update AFTER UPDATE ON match_room_assignments
WHEN NEW.provider IS NOT OLD.provider OR NEW.club_id IS NOT OLD.club_id OR NEW.activity_id IS NOT OLD.activity_id OR NEW.internal_room_id IS NOT OLD.internal_room_id OR NEW.expected_server_login IS NOT OLD.expected_server_login OR NEW.expected_room_name IS NOT OLD.expected_room_name OR NEW.status IS NOT OLD.status
BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_room_delete AFTER DELETE ON match_room_assignments BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=OLD.league_id AND match_id=OLD.match_id;
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
