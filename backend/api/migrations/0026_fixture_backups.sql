-- Immutable, reviewable alternative plans. Backups are not official fixtures.
CREATE TABLE season_fixture_backups (
 backup_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,season_id TEXT NOT NULL,calendar_revision INTEGER NOT NULL,
 division TEXT NOT NULL,seed INTEGER NOT NULL,plan_hash TEXT NOT NULL,label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
 plan_json TEXT NOT NULL,created_by_tmid_number INTEGER NOT NULL,created_at INTEGER NOT NULL,
 UNIQUE(league_id,season_id,division,calendar_revision,seed,plan_hash),
 FOREIGN KEY(league_id,season_id,calendar_revision) REFERENCES season_calendar_revisions(league_id,season_id,revision),
 FOREIGN KEY(league_id,created_by_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE INDEX idx_fixture_backups_season ON season_fixture_backups(league_id,season_id,created_at);
CREATE TRIGGER fixture_backup_guard BEFORE INSERT ON season_fixture_backups
BEGIN
 SELECT CASE WHEN NEW.calendar_revision<>(SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=NEW.league_id AND season_id=NEW.season_id) THEN RAISE(ABORT,'calendar_revision_conflict') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM season_fixture_backups WHERE league_id=NEW.league_id AND season_id=NEW.season_id)>=100 THEN RAISE(ABORT,'fixture_backup_limit') END;
END;
