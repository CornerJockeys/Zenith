-- Bind the atomic publication write to a live scheduler lease, not a caller flag.
ALTER TABLE match_publications ADD COLUMN automatic_attempt_id TEXT REFERENCES match_automatic_publication_attempts(attempt_id);
CREATE TRIGGER automatic_publication_attempt_guard BEFORE INSERT ON match_publications
WHEN NEW.execution_mode='automatic' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM match_automatic_publication_attempts a JOIN matches m ON m.league_id=a.league_id AND m.match_id=a.match_id WHERE a.attempt_id=NEW.automatic_attempt_id AND a.league_id=NEW.league_id AND a.match_id=NEW.match_id AND a.state='started' AND a.lease_until>NEW.published_at AND a.input_revision=NEW.input_revision AND a.schedule_version=m.schedule_version) THEN RAISE(ABORT,'automatic_publication_attempt_missing') END;
END;
CREATE TRIGGER staff_publication_attempt_guard BEFORE INSERT ON match_publications WHEN NEW.execution_mode<>'automatic' AND NEW.automatic_attempt_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'invalid_staff_publication_attempt'); END;
