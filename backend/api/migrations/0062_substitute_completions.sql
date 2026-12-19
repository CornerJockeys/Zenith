-- Completion is a separate immutable fact; original signing and roster stay historical.
CREATE TABLE competition_substitute_completions (
 signing_transaction_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,season_id TEXT NOT NULL,
 division TEXT NOT NULL,franchise_key TEXT NOT NULL,membership_id TEXT NOT NULL REFERENCES season_roster_memberships(membership_id),
 event_id INTEGER NOT NULL REFERENCES league_competition_events(event_id),
 match_id TEXT NOT NULL,schedule_version INTEGER NOT NULL,expected_generation INTEGER NOT NULL,effective_at INTEGER NOT NULL,
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
CREATE TRIGGER substitute_completion_guard BEFORE INSERT ON competition_substitute_completions BEGIN
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NOT EXISTS(SELECT 1 FROM league_competition_events e JOIN matches m ON m.league_id=e.league_id AND m.match_id=e.match_id
 JOIN season_roster_memberships a ON a.membership_id=NEW.membership_id AND a.league_id=e.league_id AND a.season_id=e.season_id
 JOIN season_division_rosters r ON r.league_id=e.league_id AND r.season_id=e.season_id AND r.revision=(SELECT MAX(revision) FROM season_division_rosters WHERE league_id=e.league_id AND season_id=e.season_id)
 WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.match_id=NEW.match_id AND e.season_id=NEW.season_id AND e.fixture_division=NEW.division AND e.scope_origin='at_source'
 AND e.schedule_version=NEW.schedule_version AND m.schedule_version=e.schedule_version AND m.scheduled_start_at=e.scheduled_start_at AND e.source_recorded_at BETWEEN e.scheduled_start_at AND NEW.effective_at
 AND NEW.franchise_key IN(e.home_team_key,e.away_team_key) AND a.franchise_key=NEW.franchise_key AND a.status='active' AND a.left_at>NEW.effective_at
 AND (SELECT count(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id)=1
 AND r.effective_at<=NEW.effective_at
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.substitutePlayers') x WHERE json_extract(g.value,'$.division')=NEW.division AND json_extract(g.value,'$.franchiseKey')=NEW.franchise_key AND json_extract(x.value,'$.membershipId')=NEW.membership_id AND json_extract(x.value,'$.signing.transactionId')=NEW.signing_transaction_id AND json_extract(x.value,'$.signing.duration')='match' AND json_extract(x.value,'$.signing.matchId')=NEW.match_id AND json_extract(x.value,'$.signing.scheduleVersion')=NEW.schedule_version AND json_extract(x.value,'$.signing.expiresAt')=a.left_at AND json_extract(x.value,'$.signing.startsAt')<=e.scheduled_start_at AND e.scheduled_start_at<a.left_at))
 THEN RAISE(ABORT,'substitute_completion_context_changed') END;
END;
CREATE TRIGGER substitute_completion_apply AFTER INSERT ON competition_substitute_completions BEGIN
 UPDATE season_roster_memberships SET left_at=NEW.effective_at,status='ended',updated_at=NEW.effective_at WHERE membership_id=NEW.membership_id AND league_id=NEW.league_id;
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND division=NEW.division AND scheduled_start_at>=NEW.effective_at AND status IN('scheduled','played') AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=matches.league_id AND p.match_id=matches.match_id);
END;
CREATE TRIGGER substitute_completion_no_update BEFORE UPDATE ON competition_substitute_completions BEGIN SELECT RAISE(ABORT,'substitute_completion_immutable'); END;
CREATE TRIGGER substitute_completion_no_delete BEFORE DELETE ON competition_substitute_completions BEGIN SELECT RAISE(ABORT,'substitute_completion_immutable'); END;
CREATE TABLE substitute_completion_attempts(signing_transaction_id TEXT PRIMARY KEY,next_attempt_at INTEGER NOT NULL,last_code TEXT NOT NULL);
