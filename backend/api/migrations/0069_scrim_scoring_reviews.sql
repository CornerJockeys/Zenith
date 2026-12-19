-- Reviewed calculations are not trusted race results.
CREATE TABLE scrim_scoring_reviews(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,evidence_revision INTEGER NOT NULL CHECK(evidence_revision>=0),
 plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),validity_revision INTEGER NOT NULL CHECK(validity_revision>0),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),
 result_object_key TEXT NOT NULL,result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_validity_bindings(league_id,scrim_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER scrim_scoring_review_guard BEFORE INSERT ON scrim_scoring_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id
 JOIN scrim_validity_policies p ON p.league_id=b.league_id AND p.season_id=b.season_id AND p.queue_key=b.queue_key AND p.policy=b.policy AND p.revision=b.revision
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=b.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.policy IN('competitive','casual') AND s.status='closed'
 AND s.closed_at>=a.started_at AND NEW.recorded_at>=s.closed_at
 AND s.evidence_revision=NEW.evidence_revision AND b.plan_sha256=NEW.plan_sha256 AND b.revision=NEW.validity_revision
 AND p.enabled=1 AND p.scoring_json IS NOT NULL
 AND EXISTS(SELECT 1 FROM league_admins l WHERE l.league_id=s.league_id AND l.tmid_number=NEW.actor_tmid_number AND l.status='active')
 AND NOT EXISTS(SELECT 1 FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id AND t.tmid_number=NEW.actor_tmid_number)
 AND NOT EXISTS(SELECT 1 FROM scrim_accepted_results x WHERE x.league_id=s.league_id AND x.scrim_id=s.scrim_id)
 ) THEN RAISE(ABORT,'scrim_scoring_review_context_changed') END;
END;
CREATE TRIGGER scrim_scoring_review_no_update BEFORE UPDATE ON scrim_scoring_reviews BEGIN SELECT RAISE(ABORT,'scrim_scoring_review_immutable'); END;
CREATE TRIGGER scrim_scoring_review_no_delete BEFORE DELETE ON scrim_scoring_reviews BEGIN SELECT RAISE(ABORT,'scrim_scoring_review_immutable'); END;
-- Remove only in the migration commissioning an approved authoritative
-- source and an atomic accepted-result guard. Preserve any legacy rows.
CREATE TRIGGER scrim_accepted_result_uncommissioned BEFORE INSERT ON scrim_accepted_results BEGIN
 SELECT RAISE(ABORT,'scrim_authoritative_source_uncommissioned');
END;
