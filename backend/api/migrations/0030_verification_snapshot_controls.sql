CREATE TABLE verification_config_generations(league_id TEXT PRIMARY KEY,generation INTEGER NOT NULL);
CREATE TRIGGER verification_config_0_0 AFTER INSERT ON league_settings BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_0_1 AFTER UPDATE ON league_settings BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_0_2 AFTER DELETE ON league_settings BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_1_0 AFTER INSERT ON season_roster_memberships BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_1_1 AFTER UPDATE ON season_roster_memberships BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_1_2 AFTER DELETE ON season_roster_memberships BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_2_0 AFTER INSERT ON player_records BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_2_1 AFTER UPDATE ON player_records BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_2_2 AFTER DELETE ON player_records BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_3_0 AFTER INSERT ON season_maps BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_3_1 AFTER UPDATE ON season_maps BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_3_2 AFTER DELETE ON season_maps BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_4_0 AFTER INSERT ON league_maps BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_4_1 AFTER UPDATE ON league_maps BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER verification_config_4_2 AFTER DELETE ON league_maps BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TABLE verification_snapshot_actions (
 snapshot_id TEXT PRIMARY KEY, league_id TEXT NOT NULL,match_id TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 source_generation INTEGER NOT NULL,input_revision INTEGER NOT NULL,preview_hash TEXT NOT NULL,created_at INTEGER NOT NULL,
 FOREIGN KEY(snapshot_id) REFERENCES match_verification_snapshots(snapshot_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER verification_snapshot_immutable_update BEFORE UPDATE ON match_verification_snapshots BEGIN SELECT RAISE(ABORT,'verification_snapshot_immutable'); END;
CREATE TRIGGER verification_snapshot_immutable_delete BEFORE DELETE ON match_verification_snapshots BEGIN SELECT RAISE(ABORT,'verification_snapshot_immutable'); END;
CREATE TRIGGER verification_history_immutable_update BEFORE UPDATE ON match_verification_history BEGIN SELECT RAISE(ABORT,'verification_history_immutable'); END;
CREATE TRIGGER verification_history_immutable_delete BEFORE DELETE ON match_verification_history BEGIN SELECT RAISE(ABORT,'verification_history_immutable'); END;
CREATE TRIGGER verification_outcome_insert AFTER INSERT ON match_outcome_events BEGIN UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id; END;
CREATE TRIGGER verification_ncp_insert AFTER INSERT ON match_ncp_cases BEGIN UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id; END;
CREATE TRIGGER verification_ncp_update AFTER UPDATE ON match_ncp_cases BEGIN UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id; END;
