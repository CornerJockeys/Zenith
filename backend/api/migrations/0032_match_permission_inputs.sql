-- Match-effective permission inputs are immutable, independently versioned evidence.
-- No historical values are backfilled from current player status.
CREATE TABLE match_permission_inputs (
 league_id TEXT NOT NULL, match_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
 schedule_version INTEGER NOT NULL CHECK(schedule_version>=0),
 effective_at INTEGER NOT NULL CHECK(effective_at>0),
 source TEXT NOT NULL CHECK(source IN ('staff_reviewed')),
 source_reference TEXT NOT NULL CHECK(length(source_reference) BETWEEN 1 AND 500),
 policy_version TEXT NOT NULL CHECK(length(policy_version) BETWEEN 1 AND 120),
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 inputs_json TEXT NOT NULL CHECK(json_valid(inputs_json)), recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,match_id,revision),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER match_permission_inputs_no_update BEFORE UPDATE ON match_permission_inputs
BEGIN SELECT RAISE(ABORT,'permission_inputs_immutable'); END;
CREATE TRIGGER match_permission_inputs_no_delete BEFORE DELETE ON match_permission_inputs
BEGIN SELECT RAISE(ABORT,'permission_inputs_immutable'); END;
CREATE TRIGGER match_permission_inputs_revision AFTER INSERT ON match_permission_inputs BEGIN
 UPDATE matches SET verification_input_revision=verification_input_revision+1
 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1)
 ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
