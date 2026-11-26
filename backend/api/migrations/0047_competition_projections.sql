-- Rebuilds never mutate original competition sources.
CREATE TABLE competition_projection_jobs (
 job_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, season_id TEXT NOT NULL, division TEXT NOT NULL, stage TEXT NOT NULL,
 generation INTEGER NOT NULL, through_event_id INTEGER NOT NULL, as_of INTEGER NOT NULL,
 cursor INTEGER NOT NULL DEFAULT 0, page_token TEXT, scan_complete INTEGER NOT NULL DEFAULT 0 CHECK(scan_complete IN(0,1)),
 status TEXT NOT NULL CHECK(status IN('building','ready','stale','failed')), failure_code TEXT,
 created_at INTEGER NOT NULL, completed_at INTEGER,
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id)
);
CREATE UNIQUE INDEX competition_projection_active ON competition_projection_jobs(league_id,season_id,division,stage) WHERE status='building';
CREATE INDEX competition_projection_scope ON competition_projection_jobs(league_id,season_id,division,stage,created_at);
CREATE TABLE competition_projection_inputs (
 job_id TEXT NOT NULL, event_id INTEGER NOT NULL, outcome_json TEXT NOT NULL CHECK(json_valid(outcome_json)), statistics_json TEXT NOT NULL CHECK(json_valid(statistics_json)),
 PRIMARY KEY(job_id,event_id), FOREIGN KEY(job_id) REFERENCES competition_projection_jobs(job_id), FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id)
);
CREATE TABLE competition_projection_results (
 job_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('standings','statistics','usage','eligibility')),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)), PRIMARY KEY(job_id,kind), FOREIGN KEY(job_id) REFERENCES competition_projection_jobs(job_id)
);
CREATE TRIGGER competition_projection_input_no_update BEFORE UPDATE ON competition_projection_inputs BEGIN SELECT RAISE(ABORT,'projection_input_immutable'); END;
CREATE TRIGGER competition_projection_result_no_update BEFORE UPDATE ON competition_projection_results BEGIN SELECT RAISE(ABORT,'projection_result_immutable'); END;
CREATE TABLE competition_eligibility_cache (
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, division TEXT NOT NULL, evaluated_hour INTEGER NOT NULL, generation INTEGER NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)), PRIMARY KEY(league_id,season_id,division),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id)
);
-- Fixture changes affect the authoritative standings team list and rebuild coverage.
CREATE TRIGGER competition_projection_match_insert AFTER INSERT ON matches BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER competition_projection_match_update AFTER UPDATE OF season_id,division,stage,round_key,home_team_key,away_team_key,status,schedule_version,scheduled_start_at ON matches
 WHEN OLD.season_id IS NOT NEW.season_id OR OLD.division IS NOT NEW.division OR OLD.stage IS NOT NEW.stage OR OLD.round_key IS NOT NEW.round_key OR OLD.home_team_key IS NOT NEW.home_team_key OR OLD.away_team_key IS NOT NEW.away_team_key OR OLD.status IS NOT NEW.status OR OLD.schedule_version IS NOT NEW.schedule_version OR OLD.scheduled_start_at IS NOT NEW.scheduled_start_at
 BEGIN INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1; END;
CREATE TRIGGER competition_projection_match_delete AFTER DELETE ON matches BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(OLD.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
