-- Candidate reviews can be superseded without ever commissioning scoring or credit.
CREATE TABLE scrim_review_successors(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
 review_kind TEXT NOT NULL CHECK(review_kind IN('development','scoring')),
 previous_sha256 TEXT NOT NULL CHECK(length(previous_sha256)=64),
 hold_revision INTEGER NOT NULL,expected_generation INTEGER NOT NULL,source_context TEXT NOT NULL,
 evidence_revision INTEGER NOT NULL,plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),validity_revision INTEGER,
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),result_object_key TEXT NOT NULL,result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,scrim_id,revision),UNIQUE(league_id,scrim_id,hold_revision),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE VIEW current_scrim_review_successors AS SELECT r.* FROM scrim_review_successors r WHERE NOT EXISTS(SELECT 1 FROM scrim_review_successors x WHERE x.league_id=r.league_id AND x.scrim_id=r.scrim_id AND x.revision>r.revision);
DROP VIEW current_competition_correction_holds;
CREATE VIEW current_competition_correction_holds AS SELECT c.* FROM current_competition_correction_reviews c WHERE c.action='hold'
 AND NOT EXISTS(SELECT 1 FROM match_result_replacements r WHERE c.target_kind='match' AND r.league_id=c.league_id AND r.match_id=c.target_id AND r.hold_revision=c.revision)
 AND NOT EXISTS(SELECT 1 FROM scrim_review_successors r WHERE c.target_kind='scrim' AND r.league_id=c.league_id AND r.scrim_id=c.target_id AND r.hold_revision=c.revision);
DROP VIEW competition_correction_context;
CREATE VIEW competition_correction_context AS
 SELECT m.league_id,'match' AS target_kind,m.match_id AS target_id,m.season_id,
 json_array(m.verification_input_revision,(SELECT count(*) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id),
 (SELECT max(event_id) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id),
 (SELECT result_sha256 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id),r.replacement_id) AS source_context
 FROM matches m LEFT JOIN current_match_result_replacements r ON r.league_id=m.league_id AND r.match_id=m.match_id WHERE EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)
 UNION ALL SELECT s.league_id,'scrim',s.scrim_id,s.season_id,json_array(s.evidence_revision,s.closed_at,
 (SELECT result_sha256 FROM scrim_accepted_results r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id),
 COALESCE((SELECT result_sha256 FROM current_scrim_review_successors r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id),
 (SELECT result_sha256 FROM scrim_scoring_reviews r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id),
 (SELECT result_sha256 FROM scrim_development_reviews r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id)))
 FROM scrim_intake_sessions s WHERE s.status='closed';
CREATE TRIGGER scrim_review_successor_guard BEFORE INSERT ON scrim_review_successors BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR EXISTS(SELECT 1 FROM scrim_intake_participants t WHERE t.league_id=NEW.league_id AND t.scrim_id=NEW.scrim_id AND t.tmid_number=NEW.actor_tmid_number)
 OR EXISTS(SELECT 1 FROM scrim_accepted_results r WHERE r.league_id=NEW.league_id AND r.scrim_id=NEW.scrim_id)
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT revision FROM current_scrim_review_successors r WHERE r.league_id=NEW.league_id AND r.scrim_id=NEW.scrim_id),0)
 OR NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h JOIN competition_correction_context c ON c.league_id=h.league_id AND c.target_kind=h.target_kind AND c.target_id=h.target_id WHERE h.league_id=NEW.league_id AND h.target_kind='scrim' AND h.target_id=NEW.scrim_id AND h.revision=NEW.hold_revision AND c.source_context=NEW.source_context AND json_extract(c.source_context,'$[3]')=NEW.previous_sha256)
 OR NOT EXISTS(SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=p.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.status='closed' AND s.closed_at>=a.started_at AND NEW.recorded_at>=s.closed_at AND s.evidence_revision=NEW.evidence_revision AND p.plan_sha256=NEW.plan_sha256 AND
 ((NEW.review_kind='development' AND s.policy='development' AND NEW.validity_revision IS NULL AND EXISTS(SELECT 1 FROM scrim_development_reviews r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id))
 OR (NEW.review_kind='scoring' AND s.policy IN('competitive','casual') AND EXISTS(SELECT 1 FROM scrim_scoring_reviews r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id) AND EXISTS(SELECT 1 FROM scrim_validity_bindings b JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision WHERE b.league_id=s.league_id AND b.scrim_id=s.scrim_id AND b.plan_sha256=NEW.plan_sha256 AND b.revision=NEW.validity_revision AND v.enabled=1 AND v.scoring_json IS NOT NULL))))
 THEN RAISE(ABORT,'scrim_successor_context_changed') END;
END;
CREATE TRIGGER scrim_review_successor_generation AFTER INSERT ON scrim_review_successors BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER scrim_review_successor_no_update BEFORE UPDATE ON scrim_review_successors BEGIN SELECT RAISE(ABORT,'scrim_successor_immutable'); END;
CREATE TRIGGER scrim_review_successor_no_delete BEFORE DELETE ON scrim_review_successors BEGIN SELECT RAISE(ABORT,'scrim_successor_immutable'); END;
-- Initial review cannot accidentally close a correction hold.
CREATE TRIGGER scrim_initial_scoring_hold_guard BEFORE INSERT ON scrim_scoring_reviews WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind='scrim' AND h.target_id=NEW.scrim_id) BEGIN SELECT RAISE(ABORT,'scrim_scoring_review_context_changed'); END;
CREATE TRIGGER scrim_initial_development_hold_guard BEFORE INSERT ON scrim_development_reviews WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind='scrim' AND h.target_id=NEW.scrim_id) BEGIN SELECT RAISE(ABORT,'scrim_review_context_changed'); END;
