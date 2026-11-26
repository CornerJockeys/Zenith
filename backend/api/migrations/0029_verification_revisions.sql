ALTER TABLE matches ADD COLUMN verification_input_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_verification_cases ADD COLUMN input_revision INTEGER;
CREATE TABLE match_verification_history (
 case_id TEXT NOT NULL, revision INTEGER NOT NULL, league_id TEXT NOT NULL, match_id TEXT NOT NULL,
 status TEXT NOT NULL, config_version TEXT, input_revision INTEGER, findings_json TEXT NOT NULL,
 reconciliation_json TEXT NOT NULL, recorded_at INTEGER NOT NULL,
 PRIMARY KEY(case_id,revision),
 FOREIGN KEY(case_id) REFERENCES match_verification_cases(case_id)
);
INSERT INTO match_verification_history SELECT case_id,revision,league_id,match_id,status,config_version,input_revision,findings_json,reconciliation_json,updated_at FROM match_verification_cases;
CREATE TRIGGER verification_history_insert AFTER INSERT ON match_verification_cases BEGIN
 INSERT INTO match_verification_history VALUES(NEW.case_id,NEW.revision,NEW.league_id,NEW.match_id,NEW.status,NEW.config_version,NEW.input_revision,NEW.findings_json,NEW.reconciliation_json,NEW.updated_at);
END;
CREATE TRIGGER verification_history_update AFTER UPDATE OF revision ON match_verification_cases WHEN NEW.revision<>OLD.revision BEGIN
 SELECT CASE WHEN NEW.revision<>OLD.revision+1 THEN RAISE(ABORT,'verification_case_revision_conflict') END;
 INSERT INTO match_verification_history VALUES(NEW.case_id,NEW.revision,NEW.league_id,NEW.match_id,NEW.status,NEW.config_version,NEW.input_revision,NEW.findings_json,NEW.reconciliation_json,NEW.updated_at);
END;
CREATE TRIGGER verification_input_0 AFTER INSERT ON match_replay_submissions BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_1 AFTER UPDATE OF status,raw_object_key,raw_byte_length,content_sha256,credited_franchise_key,submitting_tmid_number,submitting_discord_id,provenance_version,timing_status ON match_replay_submissions BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_2 AFTER DELETE ON match_replay_submissions BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=OLD.league_id AND match_id=OLD.match_id;
END;
CREATE TRIGGER verification_input_3 AFTER INSERT ON match_replay_parsed BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_4 AFTER UPDATE ON match_replay_parsed BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_5 AFTER DELETE ON match_replay_parsed BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=OLD.league_id AND match_id=OLD.match_id;
END;
CREATE TRIGGER verification_input_6 AFTER INSERT ON match_verification_snapshots BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_7 AFTER UPDATE ON match_verification_snapshots BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_8 AFTER DELETE ON match_verification_snapshots BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=OLD.league_id AND match_id=OLD.match_id;
END;
CREATE TRIGGER verification_input_9 AFTER INSERT ON match_completion_observations BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_10 AFTER UPDATE ON match_completion_observations BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
CREATE TRIGGER verification_input_11 AFTER DELETE ON match_completion_observations BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=OLD.league_id AND match_id=OLD.match_id;
END;
CREATE TRIGGER verification_match_changed AFTER UPDATE OF status,schedule_version,season_id,round_key,division,home_team_key,away_team_key ON matches
WHEN NEW.status IS NOT OLD.status OR NEW.schedule_version IS NOT OLD.schedule_version OR NEW.season_id IS NOT OLD.season_id OR NEW.round_key IS NOT OLD.round_key OR NEW.division IS NOT OLD.division OR NEW.home_team_key IS NOT OLD.home_team_key OR NEW.away_team_key IS NOT OLD.away_team_key BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
