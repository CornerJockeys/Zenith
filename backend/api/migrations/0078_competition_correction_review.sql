-- P0-8: append-only dispute and reaffirmation. No source or economic fact is edited.
CREATE TABLE competition_correction_reviews(
 league_id TEXT NOT NULL,target_kind TEXT NOT NULL CHECK(target_kind IN('match','scrim')),target_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),action TEXT NOT NULL CHECK(action IN('hold','reaffirm')),
 season_id TEXT NOT NULL,source_context TEXT NOT NULL CHECK(length(source_context) BETWEEN 2 AND 4000),
 expected_generation INTEGER NOT NULL CHECK(expected_generation>=0),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,target_kind,target_id,revision),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE INDEX correction_review_season ON competition_correction_reviews(league_id,season_id,target_kind,target_id,revision DESC);
-- A match with legacy/multiple source records is still reviewable but cannot be
-- reaffirmed as a unique authoritative source. No inferred historical scope.
CREATE VIEW competition_correction_context AS
 SELECT m.league_id,'match' AS target_kind,m.match_id AS target_id,m.season_id,
 json_array(m.verification_input_revision,(SELECT count(*) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id),
 (SELECT max(event_id) FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id),
 (SELECT result_sha256 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id)) AS source_context
 FROM matches m WHERE EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)
 UNION ALL
 SELECT s.league_id,'scrim',s.scrim_id,s.season_id,json_array(s.evidence_revision,s.closed_at,
 (SELECT result_sha256 FROM scrim_accepted_results r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id),
 (SELECT result_sha256 FROM scrim_scoring_reviews r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id))
 FROM scrim_intake_sessions s WHERE s.status='closed';
CREATE VIEW current_competition_correction_reviews AS
 SELECT c.* FROM competition_correction_reviews c WHERE NOT EXISTS(SELECT 1 FROM competition_correction_reviews x WHERE x.league_id=c.league_id AND x.target_kind=c.target_kind AND x.target_id=c.target_id AND x.revision>c.revision);
CREATE VIEW current_competition_correction_holds AS SELECT * FROM current_competition_correction_reviews WHERE action='hold';
CREATE TRIGGER competition_correction_review_guard BEFORE INSERT ON competition_correction_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NOT EXISTS(SELECT 1 FROM competition_correction_context c WHERE c.league_id=NEW.league_id AND c.target_kind=NEW.target_kind AND c.target_id=NEW.target_id AND c.season_id=NEW.season_id AND c.source_context=NEW.source_context)
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NEW.revision<>1+COALESCE((SELECT revision FROM current_competition_correction_reviews c WHERE c.league_id=NEW.league_id AND c.target_kind=NEW.target_kind AND c.target_id=NEW.target_id),0)
 OR (NEW.action='hold' AND EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind=NEW.target_kind AND h.target_id=NEW.target_id))
 OR (NEW.action='reaffirm' AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind=NEW.target_kind AND h.target_id=NEW.target_id AND h.source_context=NEW.source_context AND h.recorded_at<=NEW.recorded_at))
 OR (NEW.action='reaffirm' AND NEW.target_kind='match' AND json_extract(NEW.source_context,'$[1]')<>1)
 THEN RAISE(ABORT,'correction_context_changed') END;
END;
CREATE TRIGGER competition_correction_review_generation AFTER INSERT ON competition_correction_reviews BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER competition_correction_review_no_update BEFORE UPDATE ON competition_correction_reviews BEGIN SELECT RAISE(ABORT,'correction_review_immutable'); END;
CREATE TRIGGER competition_correction_review_no_delete BEFORE DELETE ON competition_correction_reviews BEGIN SELECT RAISE(ABORT,'correction_review_immutable'); END;
-- Existing credits remain immutable. No additional credits from disputed evidence.
CREATE TRIGGER correction_usage_guard BEFORE INSERT ON competition_usage_reviews WHEN EXISTS(SELECT 1 FROM league_competition_events e JOIN current_competition_correction_holds h ON h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id) BEGIN SELECT RAISE(ABORT,'correction_source_held'); END;
CREATE TRIGGER correction_suspension_credit_guard BEFORE INSERT ON competition_suspension_match_credits WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind='match' AND (h.target_id=NEW.match_id OR EXISTS(SELECT 1 FROM competition_suspension_match_credits c WHERE c.league_id=NEW.league_id AND c.suspension_id=NEW.suspension_id AND c.match_id=h.target_id))) BEGIN SELECT RAISE(ABORT,'correction_source_held'); END;
CREATE TRIGGER correction_point_guard BEFORE INSERT ON scrim_point_applications WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind='scrim' AND h.target_id=NEW.scrim_id) BEGIN SELECT RAISE(ABORT,'correction_source_held'); END;
CREATE TRIGGER correction_elo_guard BEFORE INSERT ON scrim_elo_applications WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=NEW.league_id AND h.target_kind='scrim' AND h.season_id=NEW.season_id AND (h.target_id=NEW.scrim_id OR EXISTS(SELECT 1 FROM scrim_elo_applications a WHERE a.league_id=h.league_id AND a.scrim_id=h.target_id))) BEGIN SELECT RAISE(ABORT,'correction_source_held'); END;
