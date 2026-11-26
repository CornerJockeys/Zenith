-- A development evidence acceptance is deliberately separate from the scored
-- scrim_accepted_results table. No rating/eligibility consumer may use it.
ALTER TABLE scrim_intake_sessions ADD COLUMN evidence_revision INTEGER NOT NULL DEFAULT 0 CHECK(evidence_revision>=0);
CREATE TRIGGER scrim_evidence_revision_insert AFTER INSERT ON scrim_recording_receipts BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
CREATE TRIGGER scrim_evidence_revision_update AFTER UPDATE ON scrim_recording_receipts
 WHEN NEW.receipt_id IS NOT OLD.receipt_id OR NEW.league_id IS NOT OLD.league_id OR NEW.scrim_id IS NOT OLD.scrim_id OR NEW.tmid_number IS NOT OLD.tmid_number
 OR NEW.upload_uuid IS NOT OLD.upload_uuid OR NEW.raw_object_key IS NOT OLD.raw_object_key OR NEW.raw_sha256 IS NOT OLD.raw_sha256
 OR NEW.raw_byte_length IS NOT OLD.raw_byte_length OR NEW.received_at IS NOT OLD.received_at OR NEW.archived_at IS NOT OLD.archived_at
 OR NEW.status IS NOT OLD.status OR NEW.parsed_object_key IS NOT OLD.parsed_object_key OR NEW.parsed_sha256 IS NOT OLD.parsed_sha256 OR NEW.error_code IS NOT OLD.error_code
 BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE (league_id=OLD.league_id AND scrim_id=OLD.scrim_id) OR (league_id=NEW.league_id AND scrim_id=NEW.scrim_id);
END;
CREATE TRIGGER scrim_evidence_revision_delete AFTER DELETE ON scrim_recording_receipts BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=OLD.league_id AND scrim_id=OLD.scrim_id;
END;
CREATE TRIGGER scrim_evidence_revision_lifecycle AFTER UPDATE OF status,closed_at ON scrim_intake_sessions
 WHEN NEW.status IS NOT OLD.status OR NEW.closed_at IS NOT OLD.closed_at BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
CREATE TRIGGER scrim_evidence_revision_plan AFTER INSERT ON scrim_frozen_plans BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
CREATE TRIGGER scrim_evidence_revision_activation AFTER INSERT ON scrim_plan_activations BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
CREATE TRIGGER scrim_evidence_revision_monotonic BEFORE UPDATE OF evidence_revision ON scrim_intake_sessions
 WHEN NEW.evidence_revision<>OLD.evidence_revision+1 BEGIN SELECT RAISE(ABORT,'scrim_evidence_revision_invalid'); END;
CREATE TABLE scrim_development_reviews (
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,evidence_revision INTEGER NOT NULL CHECK(evidence_revision>=0),
 plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),
 source_receipt_id TEXT NOT NULL REFERENCES scrim_recording_receipts(receipt_id),
 result_object_key TEXT NOT NULL,result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER scrim_development_review_guard BEFORE INSERT ON scrim_development_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=p.plan_sha256
 JOIN scrim_recording_receipts r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id AND r.receipt_id=NEW.source_receipt_id
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.policy='development' AND s.status='closed'
 AND s.evidence_revision=NEW.evidence_revision AND p.plan_sha256=NEW.plan_sha256 AND s.closed_at>=a.started_at AND NEW.recorded_at>=s.closed_at
 AND r.status='parsed' AND r.archived_at IS NOT NULL AND r.received_at>=a.started_at
 AND EXISTS(SELECT 1 FROM league_admins l WHERE l.league_id=s.league_id AND l.tmid_number=NEW.actor_tmid_number AND l.status='active')
 AND NOT EXISTS(SELECT 1 FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id AND t.tmid_number=NEW.actor_tmid_number)
 AND NOT EXISTS(SELECT 1 FROM scrim_accepted_results x WHERE x.league_id=s.league_id AND x.scrim_id=s.scrim_id))
 THEN RAISE(ABORT,'scrim_review_context_changed') END;
END;
CREATE TRIGGER scrim_development_review_no_update BEFORE UPDATE ON scrim_development_reviews BEGIN SELECT RAISE(ABORT,'scrim_review_immutable'); END;
CREATE TRIGGER scrim_development_review_no_delete BEFORE DELETE ON scrim_development_reviews BEGIN SELECT RAISE(ABORT,'scrim_review_immutable'); END;
