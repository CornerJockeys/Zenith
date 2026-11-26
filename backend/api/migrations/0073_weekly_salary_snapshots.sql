-- Immutable season/calendar/week salary reference. Cutoff is explicit, not a policy default.
CREATE TABLE weekly_salary_snapshots(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,calendar_revision INTEGER NOT NULL,
 week_key TEXT NOT NULL,week_starts_at INTEGER NOT NULL,week_ends_at INTEGER NOT NULL,
 cutoff_at INTEGER NOT NULL CHECK(cutoff_at>0 AND cutoff_at<=week_starts_at),
 cutoff_local TEXT NOT NULL,created_at INTEGER NOT NULL CHECK(created_at>cutoff_at),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 entry_count INTEGER NOT NULL CHECK(entry_count>=0),
 PRIMARY KEY(league_id,season_id,calendar_revision,week_key),
 FOREIGN KEY(league_id,season_id,calendar_revision) REFERENCES season_calendar_revisions(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(week_ends_at>week_starts_at)
);
CREATE TABLE weekly_salary_snapshot_entries(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,calendar_revision INTEGER NOT NULL,week_key TEXT NOT NULL,
 tmid_number INTEGER NOT NULL,salary_revision INTEGER NOT NULL,
 PRIMARY KEY(league_id,season_id,calendar_revision,week_key,tmid_number),
 FOREIGN KEY(league_id,season_id,calendar_revision,week_key) REFERENCES weekly_salary_snapshots(league_id,season_id,calendar_revision,week_key),
 FOREIGN KEY(league_id,season_id,tmid_number,salary_revision) REFERENCES player_salary_history(league_id,season_id,tmid_number,revision)
);
CREATE TRIGGER weekly_salary_snapshot_guard BEFORE INSERT ON weekly_salary_snapshots BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM seasons s JOIN season_calendar_revisions c ON c.league_id=s.league_id AND c.season_id=s.season_id
 JOIN json_each(c.config_json,'$.weeks') w
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id
 AND s.status IN('planned','registration','active')
 AND c.revision=NEW.calendar_revision AND c.created_at<=NEW.cutoff_at
 AND c.revision=(SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=s.league_id AND season_id=s.season_id)
 AND json_extract(c.config_json,'$.timeZone')='America/New_York'
 AND json_extract(w.value,'$.key')=NEW.week_key
 AND json_extract(w.value,'$.startsAt')=NEW.week_starts_at
 AND json_extract(w.value,'$.endsAt')=NEW.week_ends_at
 AND (s.starts_at IS NULL OR NEW.week_starts_at>=s.starts_at)
 AND (s.ends_at IS NULL OR NEW.week_ends_at<=s.ends_at)
 AND EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=s.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 ) OR NEW.entry_count<>(SELECT COUNT(DISTINCT h.tmid_number) FROM player_salary_history h
 WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id AND h.effective_at<=NEW.cutoff_at)
 THEN RAISE(ABORT,'salary_snapshot_conflict') END;
END;
CREATE TRIGGER weekly_salary_snapshot_entry_guard BEFORE INSERT ON weekly_salary_snapshot_entries BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM weekly_salary_snapshots s JOIN player_salary_history h
 ON h.league_id=s.league_id AND h.season_id=s.season_id AND h.tmid_number=NEW.tmid_number AND h.revision=NEW.salary_revision
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.calendar_revision=NEW.calendar_revision AND s.week_key=NEW.week_key
 AND h.effective_at<=s.cutoff_at
 AND NOT EXISTS(SELECT 1 FROM player_salary_history newer WHERE newer.league_id=h.league_id AND newer.season_id=h.season_id AND newer.tmid_number=h.tmid_number AND newer.revision>h.revision AND newer.effective_at<=s.cutoff_at)
 AND (SELECT COUNT(*) FROM weekly_salary_snapshot_entries e WHERE e.league_id=s.league_id AND e.season_id=s.season_id AND e.calendar_revision=s.calendar_revision AND e.week_key=s.week_key)<s.entry_count
 ) THEN RAISE(ABORT,'salary_snapshot_conflict') END;
END;
CREATE TRIGGER weekly_salary_snapshot_capture AFTER INSERT ON weekly_salary_snapshots BEGIN
 INSERT INTO weekly_salary_snapshot_entries(league_id,season_id,calendar_revision,week_key,tmid_number,salary_revision)
 SELECT NEW.league_id,NEW.season_id,NEW.calendar_revision,NEW.week_key,h.tmid_number,MAX(h.revision)
 FROM player_salary_history h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id AND h.effective_at<=NEW.cutoff_at GROUP BY h.tmid_number;
END;
CREATE TRIGGER weekly_salary_snapshot_no_update BEFORE UPDATE ON weekly_salary_snapshots BEGIN SELECT RAISE(ABORT,'salary_snapshot_immutable'); END;
CREATE TRIGGER weekly_salary_snapshot_no_delete BEFORE DELETE ON weekly_salary_snapshots BEGIN SELECT RAISE(ABORT,'salary_snapshot_immutable'); END;
CREATE TRIGGER weekly_salary_entry_no_update BEFORE UPDATE ON weekly_salary_snapshot_entries BEGIN SELECT RAISE(ABORT,'salary_snapshot_immutable'); END;
CREATE TRIGGER weekly_salary_entry_no_delete BEFORE DELETE ON weekly_salary_snapshot_entries BEGIN SELECT RAISE(ABORT,'salary_snapshot_immutable'); END;
