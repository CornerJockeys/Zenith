-- One immutable input event per official source, in the same transaction as its creation.
-- An event is not a standings/usage projection and does not assert a winner.
CREATE TABLE league_competition_events (
 event_id INTEGER PRIMARY KEY AUTOINCREMENT,
 league_id TEXT NOT NULL, match_id TEXT NOT NULL,
 source_kind TEXT NOT NULL CHECK(source_kind IN('publication','ncp')),
 source_id TEXT NOT NULL, source_recorded_at INTEGER NOT NULL,
 scope_origin TEXT NOT NULL CHECK(scope_origin IN('at_source','legacy_unscoped')),
 season_id TEXT, stage TEXT, round_key TEXT, fixture_division TEXT,
 home_team_key TEXT, away_team_key TEXT, schedule_version INTEGER, scheduled_start_at INTEGER,
 indexed_at INTEGER NOT NULL,
 UNIQUE(league_id,source_kind,source_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 CHECK(scope_origin='legacy_unscoped' OR (season_id IS NOT NULL AND stage IS NOT NULL AND round_key IS NOT NULL AND home_team_key IS NOT NULL AND away_team_key IS NOT NULL AND schedule_version IS NOT NULL))
);
CREATE INDEX idx_league_competition_feed ON league_competition_events(league_id,event_id);
CREATE INDEX idx_league_competition_match ON league_competition_events(league_id,match_id,event_id);
-- Existing source rows retain their identity, not a fabricated historical scope.
INSERT INTO league_competition_events(league_id,match_id,source_kind,source_id,source_recorded_at,scope_origin,indexed_at)
 SELECT league_id,match_id,'publication',publication_id,published_at,'legacy_unscoped',unixepoch() FROM match_publications ORDER BY published_at,publication_id;
INSERT INTO league_competition_events(league_id,match_id,source_kind,source_id,source_recorded_at,scope_origin,indexed_at)
 SELECT league_id,match_id,'ncp',source_id,created_at,'legacy_unscoped',unixepoch() FROM match_outcome_events WHERE outcome_type='ncp' ORDER BY created_at,source_id;
CREATE TRIGGER league_competition_publication_event AFTER INSERT ON match_publications BEGIN
 INSERT INTO league_competition_events(league_id,match_id,source_kind,source_id,source_recorded_at,scope_origin,season_id,stage,round_key,fixture_division,home_team_key,away_team_key,schedule_version,scheduled_start_at,indexed_at)
 SELECT NEW.league_id,NEW.match_id,'publication',NEW.publication_id,NEW.published_at,'at_source',m.season_id,m.stage,m.round_key,m.division,m.home_team_key,m.away_team_key,m.schedule_version,m.scheduled_start_at,unixepoch()
 FROM matches m WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id;
END;
CREATE TRIGGER league_competition_ncp_event AFTER INSERT ON match_outcome_events WHEN NEW.outcome_type='ncp' BEGIN
 INSERT INTO league_competition_events(league_id,match_id,source_kind,source_id,source_recorded_at,scope_origin,season_id,stage,round_key,fixture_division,home_team_key,away_team_key,schedule_version,scheduled_start_at,indexed_at)
 SELECT NEW.league_id,NEW.match_id,'ncp',NEW.source_id,NEW.created_at,'at_source',m.season_id,m.stage,m.round_key,m.division,m.home_team_key,m.away_team_key,m.schedule_version,m.scheduled_start_at,unixepoch()
 FROM matches m WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id;
END;
CREATE TRIGGER league_competition_event_no_update BEFORE UPDATE ON league_competition_events BEGIN SELECT RAISE(ABORT,'competition_event_immutable'); END;
CREATE TRIGGER league_competition_event_no_delete BEFORE DELETE ON league_competition_events BEGIN SELECT RAISE(ABORT,'competition_event_immutable'); END;
