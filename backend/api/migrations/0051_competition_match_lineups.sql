-- Reviewed planned lineups. These are not proof of participation or publication permission.
CREATE TABLE competition_match_lineups (
 league_id TEXT NOT NULL, match_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 season_id TEXT NOT NULL, division TEXT NOT NULL, schedule_version INTEGER NOT NULL,
 scheduled_start_at INTEGER NOT NULL, policy_revision INTEGER NOT NULL, roster_revision INTEGER NOT NULL,
 expected_generation INTEGER NOT NULL, lineup_json TEXT NOT NULL CHECK(json_valid(lineup_json)),
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,match_id,revision),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number),
 CHECK(recorded_at<scheduled_start_at)
);
CREATE TRIGGER competition_lineup_guard BEFORE INSERT ON competition_match_lineups BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>COALESCE((SELECT MAX(revision) FROM competition_match_lineups WHERE league_id=NEW.league_id AND match_id=NEW.match_id),0)+1
 OR NOT EXISTS(SELECT 1 FROM matches m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id WHERE m.league_id=NEW.league_id AND m.match_id=NEW.match_id AND m.season_id=NEW.season_id AND m.division=NEW.division AND m.schedule_version=NEW.schedule_version AND m.scheduled_start_at=NEW.scheduled_start_at AND m.status='scheduled' AND s.status='active'
 AND NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)
 AND NOT EXISTS(SELECT 1 FROM match_ncp_cases c WHERE c.league_id=m.league_id AND c.match_id=m.match_id AND c.schedule_version=m.schedule_version AND c.status='pending'))
 OR NEW.policy_revision IS NOT (SELECT revision FROM season_competition_policies WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 OR NEW.roster_revision IS NOT (SELECT revision FROM season_division_rosters WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND effective_at<=NEW.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 THEN RAISE(ABORT,'lineup_context_changed') END;
END;
CREATE TRIGGER competition_lineup_no_update BEFORE UPDATE ON competition_match_lineups BEGIN SELECT RAISE(ABORT,'lineup_immutable'); END;
CREATE TRIGGER competition_lineup_no_delete BEFORE DELETE ON competition_match_lineups BEGIN SELECT RAISE(ABORT,'lineup_immutable'); END;
CREATE TRIGGER competition_lineup_generation AFTER INSERT ON competition_match_lineups BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND match_id=NEW.match_id;
END;
