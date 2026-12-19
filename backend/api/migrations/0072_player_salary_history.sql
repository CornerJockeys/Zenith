-- Salary is a separate, player-facing value, not a live Elo projection.
-- Integer half-point units avoid floating-point cap arithmetic.
CREATE TABLE player_salary_history(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),effective_at INTEGER NOT NULL CHECK(effective_at>0),
 salary_half_units INTEGER NOT NULL CHECK(salary_half_units BETWEEN 0 AND 9007199254740991),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0 AND effective_at>=recorded_at),
 PRIMARY KEY(league_id,season_id,tmid_number,revision),
 UNIQUE(league_id,season_id,tmid_number,effective_at),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE INDEX player_salary_as_of ON player_salary_history(league_id,season_id,tmid_number,effective_at DESC);
CREATE TRIGGER player_salary_history_guard BEFORE INSERT ON player_salary_history BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM seasons s JOIN player_records p ON p.league_id=s.league_id AND p.tmid_number=NEW.tmid_number
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('planned','registration','active')
 AND (s.ends_at IS NULL OR NEW.effective_at<s.ends_at) AND p.membership_status='active'
 AND EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=s.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 ) OR NEW.revision<>1+COALESCE((SELECT MAX(h.revision) FROM player_salary_history h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id AND h.tmid_number=NEW.tmid_number),0)
 OR EXISTS(SELECT 1 FROM player_salary_history h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id AND h.tmid_number=NEW.tmid_number AND h.effective_at>=NEW.effective_at)
 THEN RAISE(ABORT,'salary_revision_conflict') END;
END;
CREATE TRIGGER player_salary_history_no_update BEFORE UPDATE ON player_salary_history BEGIN SELECT RAISE(ABORT,'salary_history_immutable'); END;
CREATE TRIGGER player_salary_history_no_delete BEFORE DELETE ON player_salary_history BEGIN SELECT RAISE(ABORT,'salary_history_immutable'); END;
