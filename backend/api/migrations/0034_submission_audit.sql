-- Append-only receipt and archive lifecycle audit. Existing rows are not invented history.
CREATE TABLE match_submission_audit (
 event_id INTEGER PRIMARY KEY AUTOINCREMENT,
 league_id TEXT NOT NULL, match_id TEXT NOT NULL, submission_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('receipt_created','receipt_state_changed','archive_attempt_started','archive_attempt_succeeded','archive_attempt_failed')),
 attempt_id TEXT, recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 details_json TEXT NOT NULL CHECK(json_valid(details_json)),
 FOREIGN KEY(submission_id) REFERENCES match_replay_submissions(submission_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
CREATE INDEX idx_match_submission_audit_scope ON match_submission_audit(league_id,match_id,submission_id,event_id);
CREATE UNIQUE INDEX idx_match_submission_audit_attempt ON match_submission_audit(attempt_id,kind) WHERE attempt_id IS NOT NULL;
CREATE TRIGGER match_submission_audit_immutable_update BEFORE UPDATE ON match_submission_audit BEGIN SELECT RAISE(ABORT,'submission_audit_immutable'); END;
CREATE TRIGGER match_submission_audit_immutable_delete BEFORE DELETE ON match_submission_audit BEGIN SELECT RAISE(ABORT,'submission_audit_immutable'); END;
CREATE TRIGGER match_submission_audit_receipt_insert AFTER INSERT ON match_replay_submissions BEGIN
 INSERT INTO match_submission_audit(league_id,match_id,submission_id,kind,recorded_at,details_json)
 VALUES(NEW.league_id,NEW.match_id,NEW.submission_id,'receipt_created',unixepoch(),
 json_object('source',NEW.source,'receivedAt',NEW.created_at,'status',NEW.status,'creditedFranchiseKey',NEW.credited_franchise_key,'actorTmidNumber',NEW.submitting_tmid_number,'provenanceVersion',NEW.provenance_version));
END;
CREATE TRIGGER match_submission_audit_receipt_update AFTER UPDATE ON match_replay_submissions
WHEN NEW.status IS NOT OLD.status OR NEW.error_code IS NOT OLD.error_code OR NEW.raw_object_key IS NOT OLD.raw_object_key OR
 NEW.content_sha256 IS NOT OLD.content_sha256 OR NEW.raw_archived_at IS NOT OLD.raw_archived_at OR
 NEW.timing_status IS NOT OLD.timing_status OR NEW.submission_deadline_at IS NOT OLD.submission_deadline_at OR NEW.deadline_source IS NOT OLD.deadline_source OR
 NEW.recovery_attempts IS NOT OLD.recovery_attempts OR NEW.recovery_due_at IS NOT OLD.recovery_due_at OR NEW.recovery_lease IS NOT OLD.recovery_lease OR
 NEW.credited_franchise_key IS NOT OLD.credited_franchise_key OR NEW.submitting_tmid_number IS NOT OLD.submitting_tmid_number OR NEW.provenance_version IS NOT OLD.provenance_version
BEGIN
 INSERT INTO match_submission_audit(league_id,match_id,submission_id,kind,recorded_at,details_json)
 VALUES(NEW.league_id,NEW.match_id,NEW.submission_id,'receipt_state_changed',unixepoch(),
 json_object('before',json_object('status',OLD.status,'errorCode',OLD.error_code,'archived',OLD.raw_object_key IS NOT NULL,'sha256',OLD.content_sha256,'archiveVerifiedAt',OLD.raw_archived_at,'timingStatus',OLD.timing_status,'deadlineAt',OLD.submission_deadline_at,'deadlineSource',OLD.deadline_source,'recoveryAttempts',OLD.recovery_attempts,'recoveryDueAt',OLD.recovery_due_at,'recoveryClaimed',OLD.recovery_lease IS NOT NULL,'creditedFranchiseKey',OLD.credited_franchise_key,'actorTmidNumber',OLD.submitting_tmid_number,'provenanceVersion',OLD.provenance_version),
 'after',json_object('status',NEW.status,'errorCode',NEW.error_code,'archived',NEW.raw_object_key IS NOT NULL,'sha256',NEW.content_sha256,'archiveVerifiedAt',NEW.raw_archived_at,'timingStatus',NEW.timing_status,'deadlineAt',NEW.submission_deadline_at,'deadlineSource',NEW.deadline_source,'recoveryAttempts',NEW.recovery_attempts,'recoveryDueAt',NEW.recovery_due_at,'recoveryClaimed',NEW.recovery_lease IS NOT NULL,'creditedFranchiseKey',NEW.credited_franchise_key,'actorTmidNumber',NEW.submitting_tmid_number,'provenanceVersion',NEW.provenance_version)));
END;
CREATE TRIGGER match_submission_received_at_immutable BEFORE UPDATE OF created_at ON match_replay_submissions
WHEN NEW.created_at IS NOT OLD.created_at BEGIN SELECT RAISE(ABORT,'submission_received_at_immutable'); END;
CREATE TRIGGER match_submission_archive_time_immutable BEFORE UPDATE OF raw_archived_at ON match_replay_submissions
WHEN OLD.raw_archived_at IS NOT NULL AND NEW.raw_archived_at IS NOT OLD.raw_archived_at BEGIN SELECT RAISE(ABORT,'submission_archive_time_immutable'); END;
CREATE TRIGGER match_completion_history_immutable_update BEFORE UPDATE ON match_completion_history BEGIN SELECT RAISE(ABORT,'completion_history_immutable'); END;
CREATE TRIGGER match_completion_history_immutable_delete BEFORE DELETE ON match_completion_history BEGIN SELECT RAISE(ABORT,'completion_history_immutable'); END;
