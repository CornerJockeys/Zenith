-- Append-only replacements, anchored to the original competition event.
CREATE TABLE match_result_replacements(
 replacement_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,match_id TEXT NOT NULL,event_id INTEGER NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),previous_source_id TEXT NOT NULL,hold_revision INTEGER NOT NULL,
 expected_generation INTEGER NOT NULL,source_context TEXT NOT NULL,
 verification_case_id TEXT NOT NULL,verification_revision INTEGER NOT NULL,config_version TEXT NOT NULL,input_revision INTEGER NOT NULL,
 source_submission_id TEXT NOT NULL,source_raw_sha256 TEXT NOT NULL CHECK(length(source_raw_sha256)=64),source_parsed_sha256 TEXT NOT NULL CHECK(length(source_parsed_sha256)=64),
 result_object_key TEXT NOT NULL,result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),
 review_json TEXT NOT NULL CHECK(json_valid(review_json)),actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL,
 UNIQUE(league_id,match_id,revision),UNIQUE(league_id,match_id,hold_revision),
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE VIEW current_match_result_replacements AS SELECT r.* FROM match_result_replacements r WHERE NOT EXISTS(SELECT 1 FROM match_result_replacements x WHERE x.league_id=r.league_id AND x.match_id=r.match_id AND x.revision>r.revision);
DROP VIEW current_competition_correction_holds;
CREATE VIEW current_competition_correction_holds AS SELECT c.* FROM current_competition_correction_reviews c WHERE c.action='hold' AND NOT EXISTS(SELECT 1 FROM match_result_replacements r WHERE c.target_kind='match' AND r.league_id=c.league_id AND r.match_id=c.target_id AND r.hold_revision=c.revision);
DROP VIEW competition_correction_context;
CREATE VIEW competition_correction_context AS
 SELECT m.league_id,'match' AS target_kind,m.match_id AS target_id,m.season_id,
 json_array(m.verification_input_revision,(SELECT count(*) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id),
 (SELECT max(event_id) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id),
 (SELECT result_sha256 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id),r.replacement_id) AS source_context
 FROM matches m LEFT JOIN current_match_result_replacements r ON r.league_id=m.league_id AND r.match_id=m.match_id WHERE EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)
 UNION ALL SELECT s.league_id,'scrim',s.scrim_id,s.season_id,json_array(s.evidence_revision,s.closed_at,
 (SELECT result_sha256 FROM scrim_accepted_results r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id),
 (SELECT result_sha256 FROM scrim_scoring_reviews r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id)) FROM scrim_intake_sessions s WHERE s.status='closed';
CREATE TRIGGER match_replacement_guard BEFORE INSERT ON match_result_replacements BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h JOIN competition_correction_context c ON c.league_id=h.league_id AND c.target_kind=h.target_kind AND c.target_id=h.target_id WHERE h.league_id=NEW.league_id AND h.target_kind='match' AND h.target_id=NEW.match_id AND h.revision=NEW.hold_revision AND c.source_context=NEW.source_context)
 OR NOT EXISTS(SELECT 1 FROM league_competition_events e JOIN match_publications p ON p.league_id=e.league_id AND p.match_id=e.match_id AND p.publication_id=e.source_id JOIN matches m ON m.league_id=e.league_id AND m.match_id=e.match_id WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.match_id=NEW.match_id AND e.source_kind='publication' AND e.scope_origin='at_source' AND m.status='played' AND m.verification_input_revision=NEW.input_revision AND p.config_version=NEW.config_version AND (SELECT count(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id)=1 AND NEW.previous_source_id=COALESCE((SELECT replacement_id FROM current_match_result_replacements r WHERE r.league_id=e.league_id AND r.match_id=e.match_id),e.source_id))
 OR NEW.revision<>1+COALESCE((SELECT revision FROM current_match_result_replacements r WHERE r.league_id=NEW.league_id AND r.match_id=NEW.match_id),0)
 OR NOT EXISTS(SELECT 1 FROM match_verification_cases c WHERE c.league_id=NEW.league_id AND c.match_id=NEW.match_id AND c.case_id=NEW.verification_case_id AND c.revision=NEW.verification_revision AND c.status='pass' AND c.config_version=NEW.config_version AND c.input_revision=NEW.input_revision)
 OR NOT EXISTS(SELECT 1 FROM match_replay_submissions s JOIN match_replay_parsed p ON p.submission_id=s.submission_id WHERE s.league_id=NEW.league_id AND s.match_id=NEW.match_id AND s.submission_id=NEW.source_submission_id AND s.status='parsed' AND s.provenance_version=1 AND s.content_sha256=NEW.source_raw_sha256 AND p.parsed_sha256=NEW.source_parsed_sha256)
 THEN RAISE(ABORT,'replacement_context_changed') END;
END;
CREATE TRIGGER match_replacement_generation AFTER INSERT ON match_result_replacements BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND season_id=(SELECT season_id FROM league_competition_events WHERE event_id=NEW.event_id) AND status='scheduled' AND division=(SELECT fixture_division FROM league_competition_events WHERE event_id=NEW.event_id) AND scheduled_start_at>=(SELECT scheduled_start_at FROM league_competition_events WHERE event_id=NEW.event_id);
END;
CREATE TRIGGER match_replacement_no_update BEFORE UPDATE ON match_result_replacements BEGIN SELECT RAISE(ABORT,'replacement_immutable'); END;
CREATE TRIGGER match_replacement_no_delete BEFORE DELETE ON match_result_replacements BEGIN SELECT RAISE(ABORT,'replacement_immutable'); END;
CREATE TABLE replacement_usage_reviews(
 event_id INTEGER NOT NULL,replacement_id TEXT NOT NULL,league_id TEXT NOT NULL,season_id TEXT NOT NULL,policy_revision INTEGER NOT NULL,roster_revision INTEGER NOT NULL,
 allocation_json TEXT NOT NULL CHECK(json_valid(allocation_json)),actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),source_reference TEXT NOT NULL CHECK(length(source_reference) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL,lineup_revision INTEGER,expected_generation INTEGER NOT NULL,
 PRIMARY KEY(event_id,replacement_id),FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),FOREIGN KEY(replacement_id) REFERENCES match_result_replacements(replacement_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_competition_policies(league_id,season_id,revision),FOREIGN KEY(league_id,season_id,roster_revision) REFERENCES season_division_rosters(league_id,season_id,revision),FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE VIEW effective_competition_usage_reviews AS
 SELECT v.event_id,v.league_id,v.season_id,v.policy_revision,v.roster_revision,v.allocation_json,v.actor_tmid_number,v.reason,v.source_reference,v.recorded_at,v.lineup_revision FROM competition_usage_reviews v WHERE NOT EXISTS(SELECT 1 FROM current_match_result_replacements r WHERE r.event_id=v.event_id)
 UNION ALL SELECT v.event_id,v.league_id,v.season_id,v.policy_revision,v.roster_revision,v.allocation_json,v.actor_tmid_number,v.reason,v.source_reference,v.recorded_at,v.lineup_revision FROM replacement_usage_reviews v JOIN current_match_result_replacements r ON r.event_id=v.event_id AND r.replacement_id=v.replacement_id;
CREATE TRIGGER replacement_usage_guard BEFORE INSERT ON replacement_usage_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM current_match_result_replacements r JOIN league_competition_events e ON e.event_id=r.event_id WHERE r.replacement_id=NEW.replacement_id AND r.event_id=NEW.event_id AND r.league_id=NEW.league_id AND e.season_id=NEW.season_id AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id))
 OR NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.policy_revision IS NOT (SELECT p.revision FROM season_competition_policies p JOIN league_competition_events e ON e.event_id=NEW.event_id WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.effective_at<=e.scheduled_start_at ORDER BY p.effective_at DESC LIMIT 1)
 OR NEW.roster_revision IS NOT (SELECT r.revision FROM season_division_rosters r JOIN league_competition_events e ON e.event_id=NEW.event_id WHERE r.league_id=NEW.league_id AND r.season_id=NEW.season_id AND r.policy_revision=NEW.policy_revision AND r.effective_at<=e.scheduled_start_at ORDER BY r.effective_at DESC LIMIT 1)
 OR (json_extract(NEW.allocation_json,'$.schema')='zenith.covered-slot-allocation.v1' AND (NEW.lineup_revision IS NULL OR NEW.lineup_revision IS NOT json_extract(NEW.allocation_json,'$.lineupRevision') OR NOT EXISTS(SELECT 1 FROM league_competition_events e JOIN competition_match_lineups l ON l.league_id=e.league_id AND l.match_id=e.match_id AND l.revision=NEW.lineup_revision WHERE e.event_id=NEW.event_id AND l.season_id=e.season_id AND l.division=e.fixture_division AND l.schedule_version=e.schedule_version AND l.scheduled_start_at=e.scheduled_start_at AND l.policy_revision=NEW.policy_revision AND l.roster_revision=NEW.roster_revision)))
 OR (json_extract(NEW.allocation_json,'$.schema') IS NOT 'zenith.covered-slot-allocation.v1' AND NEW.lineup_revision IS NOT NULL)
 THEN RAISE(ABORT,'usage_context_changed') END;
END;
CREATE TRIGGER replacement_usage_generation AFTER INSERT ON replacement_usage_reviews BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE matches SET verification_input_revision=verification_input_revision+1 WHERE league_id=NEW.league_id AND season_id=NEW.season_id AND status='scheduled' AND division=(SELECT fixture_division FROM league_competition_events WHERE event_id=NEW.event_id) AND scheduled_start_at>=(SELECT scheduled_start_at FROM league_competition_events WHERE event_id=NEW.event_id);
END;
CREATE TRIGGER replacement_usage_no_update BEFORE UPDATE ON replacement_usage_reviews BEGIN SELECT RAISE(ABORT,'usage_review_immutable'); END;
CREATE TRIGGER replacement_usage_no_delete BEFORE DELETE ON replacement_usage_reviews BEGIN SELECT RAISE(ABORT,'usage_review_immutable'); END;
CREATE TRIGGER original_usage_replacement_guard BEFORE INSERT ON competition_usage_reviews WHEN EXISTS(SELECT 1 FROM current_match_result_replacements r WHERE r.event_id=NEW.event_id) BEGIN SELECT RAISE(ABORT,'usage_context_changed'); END;
CREATE TRIGGER replacement_suspension_credit_guard BEFORE INSERT ON competition_suspension_match_credits WHEN EXISTS(SELECT 1 FROM current_match_result_replacements r WHERE r.event_id=NEW.event_id AND r.league_id=NEW.league_id) OR EXISTS(SELECT 1 FROM competition_suspension_match_credits c JOIN current_match_result_replacements r ON r.event_id=c.event_id WHERE c.league_id=NEW.league_id AND c.suspension_id=NEW.suspension_id) BEGIN SELECT RAISE(ABORT,'correction_source_held'); END;
