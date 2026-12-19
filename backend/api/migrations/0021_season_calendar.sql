-- Immutable calendar revisions; published fixtures retain their original competitive week.
CREATE TABLE season_calendar_revisions (
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 config_json TEXT NOT NULL, created_by_tmid_number INTEGER NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,created_by_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE season_fixture_publications (
 publication_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, season_id TEXT NOT NULL,
 division TEXT NOT NULL, calendar_revision INTEGER NOT NULL, seed INTEGER NOT NULL,
 plan_hash TEXT NOT NULL, fixture_count INTEGER NOT NULL CHECK(fixture_count>0),
 created_by_tmid_number INTEGER NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(league_id,season_id,division),
 FOREIGN KEY(league_id,season_id,calendar_revision) REFERENCES season_calendar_revisions(league_id,season_id,revision),
 FOREIGN KEY(league_id,created_by_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
ALTER TABLE matches ADD COLUMN fixture_publication_id TEXT REFERENCES season_fixture_publications(publication_id);
CREATE TRIGGER calendar_revision_guard BEFORE INSERT ON season_calendar_revisions
BEGIN
 SELECT CASE WHEN NEW.revision != COALESCE((SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=NEW.league_id AND season_id=NEW.season_id),0)+1
 THEN RAISE(ABORT,'calendar_revision_conflict') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM season_fixture_publications WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 THEN RAISE(ABORT,'calendar_published') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND status IN ('planned','registration','active'))
 THEN RAISE(ABORT,'season_not_editable') END;
END;
CREATE TRIGGER fixture_publication_guard BEFORE INSERT ON season_fixture_publications
BEGIN
 SELECT CASE WHEN NEW.calendar_revision != (SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=NEW.league_id AND season_id=NEW.season_id)
 THEN RAISE(ABORT,'calendar_revision_conflict') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND status IN ('planned','registration','active'))
 THEN RAISE(ABORT,'season_not_editable') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM matches WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND stage='regular' AND (division=NEW.division OR division IS NULL))
 THEN RAISE(ABORT,'existing_regular_fixtures') END;
END;
CREATE TRIGGER generated_fixture_insert_guard BEFORE INSERT ON matches
WHEN NEW.stage='regular'
BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM season_fixture_publications p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND (p.division=NEW.division OR NEW.division IS NULL) AND (NEW.fixture_publication_id IS NULL OR NEW.fixture_publication_id<>p.publication_id))
 THEN RAISE(ABORT,'published_fixture_scope') END;
 SELECT CASE WHEN NEW.fixture_publication_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM season_fixture_publications p WHERE p.publication_id=NEW.fixture_publication_id AND p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.division=NEW.division)
 THEN RAISE(ABORT,'fixture_publication_scope') END;
 SELECT CASE WHEN NEW.fixture_publication_id IS NOT NULL AND (SELECT COUNT(*) FROM franchises WHERE league_id=NEW.league_id AND status='active' AND franchise_key IN(NEW.home_team_key,NEW.away_team_key))<>2
 THEN RAISE(ABORT,'inactive_fixture_team') END;
END;
CREATE TRIGGER generated_fixture_identity_guard BEFORE UPDATE OF league_id,season_id,round_key,stage,division,home_team_key,away_team_key,fixture_publication_id ON matches
WHEN OLD.fixture_publication_id IS NOT NULL AND (NEW.league_id IS NOT OLD.league_id OR NEW.season_id IS NOT OLD.season_id OR NEW.round_key IS NOT OLD.round_key OR NEW.stage IS NOT OLD.stage OR NEW.division IS NOT OLD.division OR NEW.home_team_key IS NOT OLD.home_team_key OR NEW.away_team_key IS NOT OLD.away_team_key OR NEW.fixture_publication_id IS NOT OLD.fixture_publication_id)
BEGIN SELECT RAISE(ABORT,'generated_fixture_identity_locked'); END;
