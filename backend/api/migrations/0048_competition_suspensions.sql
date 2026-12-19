-- Manual competitive suspensions are personal and independent of roster affiliation.
-- Eligibility suspension is derived from historical eligibility, never a manual case.
CREATE TABLE competition_suspensions (
 suspension_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, tmid_number INTEGER NOT NULL,
 scope TEXT NOT NULL CHECK(scope IN('official','scrims','both')),
 starts_at INTEGER NOT NULL CHECK(starts_at>0), ends_at INTEGER,
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 UNIQUE(league_id,suspension_id),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(actor_tmid_number<>tmid_number), CHECK(starts_at>=recorded_at), CHECK(ends_at IS NULL OR ends_at>starts_at)
);
CREATE INDEX competition_suspension_player ON competition_suspensions(league_id,tmid_number,starts_at);
CREATE TABLE competition_suspension_releases (
 league_id TEXT NOT NULL, suspension_id TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL, released_at INTEGER NOT NULL CHECK(released_at>0),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 PRIMARY KEY(league_id,suspension_id),
 FOREIGN KEY(league_id,suspension_id) REFERENCES competition_suspensions(league_id,suspension_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER competition_suspension_issue_guard BEFORE INSERT ON competition_suspensions BEGIN
 SELECT CASE WHEN NOT (
 EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active') OR
 EXISTS(SELECT 1 FROM staff_assignments a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.department='security' AND EXISTS(SELECT 1 FROM staff_departments d WHERE d.league_id=a.league_id AND d.department_key=a.department AND d.status='active') AND a.scope_type='league' AND a.status='active' AND a.starts_at<=NEW.recorded_at AND (a.ends_at IS NULL OR a.ends_at>NEW.recorded_at))
 ) THEN RAISE(ABORT,'suspension_staff_required') END;
END;
CREATE TRIGGER competition_suspension_release_guard BEFORE INSERT ON competition_suspension_releases BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM competition_suspensions s WHERE s.league_id=NEW.league_id AND s.suspension_id=NEW.suspension_id AND s.tmid_number<>NEW.actor_tmid_number AND s.recorded_at<=NEW.released_at AND (s.ends_at IS NULL OR s.ends_at>NEW.released_at)) THEN RAISE(ABORT,'suspension_not_releasable') END;
 SELECT CASE WHEN NOT (
 EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active') OR
 EXISTS(SELECT 1 FROM staff_assignments a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.department='security' AND EXISTS(SELECT 1 FROM staff_departments d WHERE d.league_id=a.league_id AND d.department_key=a.department AND d.status='active') AND a.scope_type='league' AND a.status='active' AND a.starts_at<=NEW.released_at AND (a.ends_at IS NULL OR a.ends_at>NEW.released_at))
 ) THEN RAISE(ABORT,'suspension_staff_required') END;
END;
CREATE TRIGGER competition_suspension_no_update BEFORE UPDATE ON competition_suspensions BEGIN SELECT RAISE(ABORT,'suspension_immutable'); END;
CREATE TRIGGER competition_suspension_no_delete BEFORE DELETE ON competition_suspensions BEGIN SELECT RAISE(ABORT,'suspension_immutable'); END;
CREATE TRIGGER competition_suspension_release_no_update BEFORE UPDATE ON competition_suspension_releases BEGIN SELECT RAISE(ABORT,'suspension_immutable'); END;
CREATE TRIGGER competition_suspension_release_no_delete BEFORE DELETE ON competition_suspension_releases BEGIN SELECT RAISE(ABORT,'suspension_immutable'); END;
CREATE TRIGGER competition_suspension_generation AFTER INSERT ON competition_suspensions BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND status='scheduled' AND scheduled_start_at>=NEW.starts_at AND (NEW.ends_at IS NULL OR scheduled_start_at<NEW.ends_at) AND NEW.scope IN('official','both');
END;
CREATE TRIGGER competition_suspension_release_generation AFTER INSERT ON competition_suspension_releases BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND status='scheduled' AND scheduled_start_at>=NEW.released_at AND EXISTS(SELECT 1 FROM competition_suspensions s WHERE s.league_id=NEW.league_id AND s.suspension_id=NEW.suspension_id AND s.scope IN('official','both'));
END;
