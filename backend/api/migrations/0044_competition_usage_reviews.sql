-- Reviewed participation/charge allocations are distinct from telemetry and outcomes.
-- One original allocation per official source. P0-8 will own superseding corrections.
CREATE TABLE competition_usage_reviews (
 event_id INTEGER PRIMARY KEY,
 league_id TEXT NOT NULL, season_id TEXT NOT NULL, policy_revision INTEGER NOT NULL, roster_revision INTEGER NOT NULL,
 allocation_json TEXT NOT NULL CHECK(json_valid(allocation_json)),
 actor_tmid_number INTEGER NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 source_reference TEXT NOT NULL CHECK(length(source_reference) BETWEEN 1 AND 500), recorded_at INTEGER NOT NULL,
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER competition_usage_review_scope BEFORE INSERT ON competition_usage_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.season_id=NEW.season_id AND e.scope_origin='at_source' AND e.scheduled_start_at IS NOT NULL AND (SELECT COUNT(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id)=1) THEN RAISE(ABORT,'usage_event_scope_changed') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active') THEN RAISE(ABORT,'league_admin_required') END;
 SELECT CASE WHEN NEW.policy_revision IS NOT (SELECT p.revision FROM season_competition_policies p JOIN league_competition_events e ON e.event_id=NEW.event_id WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.effective_at<=e.scheduled_start_at ORDER BY p.effective_at DESC LIMIT 1) OR NEW.roster_revision IS NOT (SELECT r.revision FROM season_division_rosters r JOIN league_competition_events e ON e.event_id=NEW.event_id WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.policy_revision=NEW.policy_revision AND r.effective_at<=e.scheduled_start_at ORDER BY r.effective_at DESC LIMIT 1) THEN RAISE(ABORT,'usage_context_changed') END;
END;
CREATE TRIGGER competition_usage_review_no_update BEFORE UPDATE ON competition_usage_reviews BEGIN SELECT RAISE(ABORT,'usage_review_immutable'); END;
CREATE TRIGGER competition_usage_review_no_delete BEFORE DELETE ON competition_usage_reviews BEGIN SELECT RAISE(ABORT,'usage_review_immutable'); END;
CREATE TRIGGER competition_usage_review_generation AFTER INSERT ON competition_usage_reviews BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1
 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND status='scheduled'
 AND division=(SELECT fixture_division FROM league_competition_events WHERE event_id=NEW.event_id)
 AND scheduled_start_at>=(SELECT scheduled_start_at FROM league_competition_events WHERE event_id=NEW.event_id);
END;
