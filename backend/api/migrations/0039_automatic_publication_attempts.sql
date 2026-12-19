-- Durable attempts for the dormant automatic publication scheduler.
CREATE TABLE match_automatic_publication_attempts (
 attempt_id TEXT PRIMARY KEY, league_id TEXT NOT NULL, match_id TEXT NOT NULL,
 schedule_version INTEGER NOT NULL, input_revision INTEGER NOT NULL,
 started_at INTEGER NOT NULL, lease_until INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN('started','published','blocked','failed','skipped','interrupted')),
 completed_at INTEGER, next_attempt_at INTEGER, reason_json TEXT CHECK(reason_json IS NULL OR json_valid(reason_json)),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 CHECK((state='started' AND completed_at IS NULL AND next_attempt_at IS NULL) OR (state<>'started' AND completed_at IS NOT NULL AND next_attempt_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_auto_publication_one_lease ON match_automatic_publication_attempts(league_id,match_id) WHERE state='started';
CREATE INDEX idx_auto_publication_attempt_history ON match_automatic_publication_attempts(league_id,match_id,schedule_version,started_at);
CREATE TRIGGER auto_publication_attempt_no_delete BEFORE DELETE ON match_automatic_publication_attempts BEGIN SELECT RAISE(ABORT,'automatic_attempt_immutable'); END;
CREATE TRIGGER auto_publication_attempt_terminal_immutable BEFORE UPDATE ON match_automatic_publication_attempts
 WHEN OLD.state<>'started' OR NEW.state='started' OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.league_id IS NOT OLD.league_id OR NEW.match_id IS NOT OLD.match_id OR NEW.schedule_version IS NOT OLD.schedule_version OR NEW.input_revision IS NOT OLD.input_revision OR NEW.started_at IS NOT OLD.started_at OR NEW.lease_until IS NOT OLD.lease_until
 BEGIN SELECT RAISE(ABORT,'automatic_attempt_immutable'); END;
