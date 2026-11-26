-- Preserve original human provenance while allowing explicit system credits.
DROP TRIGGER suspension_match_credit_guard;
DROP TRIGGER suspension_match_credit_no_update;
DROP TRIGGER suspension_match_credit_no_delete;
DROP TRIGGER suspension_match_credit_generation;
DROP TRIGGER suspension_match_release_guard;
DROP TRIGGER suspension_match_credit_policy_guard;
ALTER TABLE competition_suspension_match_credits RENAME TO suspension_credits_before_system;
CREATE TABLE competition_suspension_match_credits (
 league_id TEXT NOT NULL, suspension_id TEXT NOT NULL, match_id TEXT NOT NULL,
 event_id INTEGER NOT NULL, actor_tmid_number INTEGER,
 execution_mode TEXT NOT NULL DEFAULT 'staff' CHECK(execution_mode IN('staff','automatic')),
 policy_revision INTEGER NOT NULL, roster_revision INTEGER NOT NULL,
 franchise_key TEXT NOT NULL, slot_key TEXT NOT NULL,
 expected_generation INTEGER NOT NULL, recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 CHECK((execution_mode='staff' AND actor_tmid_number IS NOT NULL) OR (execution_mode='automatic' AND actor_tmid_number IS NULL)),
 PRIMARY KEY(league_id,suspension_id,match_id),
 UNIQUE(league_id,suspension_id,event_id),
 FOREIGN KEY(league_id,suspension_id) REFERENCES competition_suspension_match_terms(league_id,suspension_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);

INSERT INTO competition_suspension_match_credits(league_id,suspension_id,match_id,event_id,actor_tmid_number,policy_revision,roster_revision,franchise_key,slot_key,expected_generation,recorded_at,reason)
 SELECT league_id,suspension_id,match_id,event_id,actor_tmid_number,policy_revision,roster_revision,franchise_key,slot_key,expected_generation,recorded_at,reason FROM suspension_credits_before_system;
DROP TABLE suspension_credits_before_system;
CREATE TRIGGER suspension_match_credit_guard BEFORE INSERT ON competition_suspension_match_credits BEGIN
 SELECT CASE WHEN NEW.execution_mode='automatic' AND NOT EXISTS(SELECT 1 FROM league_competition_events e JOIN season_competition_policies p ON p.league_id=e.league_id AND p.season_id=e.season_id AND p.revision=NEW.policy_revision WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND json_extract(p.policy_json,'$.suspensionService.mode')='automatic') THEN RAISE(ABORT,'suspension_service_automatic_disabled') END;
 SELECT CASE WHEN NEW.execution_mode='staff' AND NOT (
 EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active') OR
 EXISTS(SELECT 1 FROM staff_assignments a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.department='security' AND EXISTS(SELECT 1 FROM staff_departments d WHERE d.league_id=a.league_id AND d.department_key=a.department AND d.status='active') AND a.scope_type='league' AND a.status='active' AND a.starts_at<=NEW.recorded_at AND (a.ends_at IS NULL OR a.ends_at>NEW.recorded_at))
 ) THEN RAISE(ABORT,'suspension_staff_required') END;
 SELECT CASE WHEN NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NOT EXISTS(SELECT 1 FROM competition_suspensions s JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id
 JOIN league_competition_events e ON e.event_id=NEW.event_id AND e.league_id=s.league_id AND e.match_id=NEW.match_id
 JOIN matches m ON m.league_id=e.league_id AND m.match_id=e.match_id
 WHERE s.league_id=NEW.league_id AND s.suspension_id=NEW.suspension_id AND (NEW.execution_mode='automatic' OR s.tmid_number<>NEW.actor_tmid_number)
 AND e.scope_origin='at_source' AND e.scheduled_start_at>=s.starts_at AND e.source_recorded_at>=e.scheduled_start_at AND e.source_recorded_at<=NEW.recorded_at
 AND (e.source_kind='publication' AND m.status='played' OR (e.source_kind='ncp' AND t.count_ncp=1 AND m.status IN('scheduled','played')))
 AND m.schedule_version=e.schedule_version AND m.scheduled_start_at=e.scheduled_start_at
 AND NEW.franchise_key IN(e.home_team_key,e.away_team_key)
 AND NEW.policy_revision IS (SELECT revision FROM season_competition_policies WHERE league_id=e.league_id AND season_id=e.season_id AND effective_at<=e.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 AND NEW.roster_revision IS (SELECT revision FROM season_division_rosters WHERE league_id=e.league_id AND season_id=e.season_id AND effective_at<=e.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 AND (SELECT count(*) FROM league_competition_events z WHERE z.league_id=e.league_id AND z.match_id=e.match_id)=1
 AND NOT EXISTS(SELECT 1 FROM competition_suspension_releases r WHERE r.league_id=s.league_id AND r.suspension_id=s.suspension_id)
 AND (SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id)<t.required_matches)
 THEN RAISE(ABORT,'suspension_service_context_changed') END;
END;

CREATE TRIGGER suspension_match_credit_no_update BEFORE UPDATE ON competition_suspension_match_credits BEGIN SELECT RAISE(ABORT,'suspension_immutable'); END;
CREATE TRIGGER suspension_match_credit_no_delete BEFORE DELETE ON competition_suspension_match_credits BEGIN SELECT RAISE(ABORT,'suspension_immutable'); END;
CREATE TRIGGER suspension_match_credit_generation AFTER INSERT ON competition_suspension_match_credits BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND status IN('scheduled','played') AND scheduled_start_at>=NEW.recorded_at AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=matches.league_id AND p.match_id=matches.match_id);
END;
CREATE TRIGGER suspension_match_release_guard BEFORE INSERT ON competition_suspension_releases BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM competition_suspension_match_terms t WHERE t.league_id=NEW.league_id AND t.suspension_id=NEW.suspension_id AND t.required_matches<=(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=t.league_id AND c.suspension_id=t.suspension_id)) THEN RAISE(ABORT,'suspension_not_releasable') END;
END;

-- Enforce the season-effective service policy at the same atomic write boundary
-- as the existing case/fixture/generation checks. No policy means existing
-- explicit staff review remains valid; no new automatic default is invented.
CREATE TRIGGER suspension_match_credit_policy_guard BEFORE INSERT ON competition_suspension_match_credits BEGIN
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM league_competition_events e
  JOIN season_competition_policies p ON p.league_id=e.league_id AND p.season_id=e.season_id AND p.revision=NEW.policy_revision
  WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.source_kind='ncp'
  AND json_extract(p.policy_json,'$.suspensionService.countNcp')=0
 ) THEN RAISE(ABORT,'suspension_service_policy_ncp_disabled') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM league_competition_events e
  JOIN season_competition_policies p ON p.league_id=e.league_id AND p.season_id=e.season_id AND p.revision=NEW.policy_revision
  JOIN competition_suspensions target ON target.league_id=NEW.league_id AND target.suspension_id=NEW.suspension_id
  WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND json_extract(p.policy_json,'$.suspensionService.overlap')='consecutive'
  AND (
   EXISTS(SELECT 1 FROM competition_suspension_match_credits c JOIN competition_suspensions s ON s.league_id=c.league_id AND s.suspension_id=c.suspension_id
    WHERE c.league_id=NEW.league_id AND c.match_id=NEW.match_id AND s.tmid_number=target.tmid_number)
   OR EXISTS(SELECT 1 FROM competition_suspensions s JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id
    WHERE s.league_id=target.league_id AND s.tmid_number=target.tmid_number AND s.starts_at<=e.scheduled_start_at
    AND (s.starts_at<target.starts_at OR s.starts_at=target.starts_at AND (s.recorded_at<target.recorded_at OR s.recorded_at=target.recorded_at AND s.suspension_id<target.suspension_id))
    AND NOT EXISTS(SELECT 1 FROM competition_suspension_releases r WHERE r.league_id=s.league_id AND r.suspension_id=s.suspension_id AND r.released_at<=e.scheduled_start_at)
    AND (SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id AND c.recorded_at<=e.scheduled_start_at)<t.required_matches)
  )
 ) THEN RAISE(ABORT,'suspension_service_consecutive_case_required') END;
END;

CREATE TABLE suspension_service_attempts (
 league_id TEXT NOT NULL,suspension_id TEXT NOT NULL,event_id INTEGER NOT NULL,
 attempt_count INTEGER NOT NULL CHECK(attempt_count>0),next_attempt_at INTEGER NOT NULL,last_code TEXT NOT NULL,
 PRIMARY KEY(league_id,suspension_id,event_id),
 FOREIGN KEY(league_id,suspension_id) REFERENCES competition_suspension_match_terms(league_id,suspension_id),
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id)
);
