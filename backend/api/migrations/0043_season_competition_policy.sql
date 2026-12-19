-- Season-effective competition policies and complete division-roster revisions.
-- Existing franchise membership remains the access/identity relationship.
CREATE TABLE season_competition_policies (
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 effective_at INTEGER NOT NULL CHECK(effective_at>0), policy_json TEXT NOT NULL CHECK(json_valid(policy_json)),
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500), recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,season_id,revision), UNIQUE(league_id,season_id,effective_at),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TABLE season_division_rosters (
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 effective_at INTEGER NOT NULL CHECK(effective_at>0), policy_revision INTEGER NOT NULL,
 roster_json TEXT NOT NULL CHECK(json_valid(roster_json)),
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500), recorded_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,season_id,revision), UNIQUE(league_id,season_id,effective_at),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER competition_policy_no_update BEFORE UPDATE ON season_competition_policies BEGIN SELECT RAISE(ABORT,'competition_policy_immutable'); END;
CREATE TRIGGER competition_policy_no_delete BEFORE DELETE ON season_competition_policies BEGIN SELECT RAISE(ABORT,'competition_policy_immutable'); END;
CREATE TRIGGER division_roster_no_update BEFORE UPDATE ON season_division_rosters BEGIN SELECT RAISE(ABORT,'division_roster_immutable'); END;
CREATE TRIGGER division_roster_no_delete BEFORE DELETE ON season_division_rosters BEGIN SELECT RAISE(ABORT,'division_roster_immutable'); END;
CREATE TRIGGER competition_policy_insert_guard BEFORE INSERT ON season_competition_policies BEGIN
 SELECT CASE WHEN NEW.revision<>COALESCE((SELECT MAX(revision) FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id),0)+1 OR NEW.effective_at<=COALESCE((SELECT MAX(effective_at) FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id),0) THEN RAISE(ABORT,'competition_revision_conflict') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM league_competition_events e JOIN matches m ON m.league_id=e.league_id AND m.match_id=e.match_id WHERE e.league_id=NEW.league_id AND (e.season_id=NEW.season_id OR e.scope_origin='legacy_unscoped' AND m.season_id=NEW.season_id) AND (e.scheduled_start_at IS NULL OR e.scheduled_start_at>=NEW.effective_at)) THEN RAISE(ABORT,'competition_history_requires_correction') END;
END;
CREATE TRIGGER division_roster_insert_guard BEFORE INSERT ON season_division_rosters BEGIN
 SELECT CASE WHEN NEW.revision<>COALESCE((SELECT MAX(revision) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id),0)+1 OR NEW.effective_at<=COALESCE((SELECT MAX(effective_at) FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id),0) THEN RAISE(ABORT,'competition_revision_conflict') END;
 SELECT CASE WHEN NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.effective_at ORDER BY effective_at DESC LIMIT 1) THEN RAISE(ABORT,'competition_policy_changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM league_competition_events e JOIN matches m ON m.league_id=e.league_id AND m.match_id=e.match_id WHERE e.league_id=NEW.league_id AND (e.season_id=NEW.season_id OR e.scope_origin='legacy_unscoped' AND m.season_id=NEW.season_id) AND (e.scheduled_start_at IS NULL OR e.scheduled_start_at>=NEW.effective_at)) THEN RAISE(ABORT,'competition_history_requires_correction') END;
END;
CREATE TRIGGER competition_policy_generation AFTER INSERT ON season_competition_policies BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND scheduled_start_at>=NEW.effective_at AND status IN('scheduled','played');
END;
CREATE TRIGGER division_roster_generation AFTER INSERT ON season_division_rosters BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND scheduled_start_at>=NEW.effective_at AND status IN('scheduled','played');
END;
