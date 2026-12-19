-- Preserve old completion/receipt records without guessing their schedule scope.
ALTER TABLE match_completion_observations ADD COLUMN schedule_version INTEGER CHECK(schedule_version>=0);
ALTER TABLE match_completion_history ADD COLUMN schedule_version INTEGER CHECK(schedule_version>=0);
ALTER TABLE match_replay_submissions ADD COLUMN receipt_schedule_version INTEGER CHECK(receipt_schedule_version>=0);
CREATE VIEW current_match_completion AS
 SELECT c.* FROM match_completion_observations c JOIN matches m
 ON m.league_id=c.league_id AND m.match_id=c.match_id AND m.schedule_version=c.schedule_version
 WHERE m.status IN('scheduled','played') AND m.scheduled_start_at IS NOT NULL;
CREATE TRIGGER receipt_schedule_scope_immutable BEFORE UPDATE OF receipt_schedule_version ON match_replay_submissions
 WHEN NEW.receipt_schedule_version IS NOT OLD.receipt_schedule_version
 BEGIN SELECT RAISE(ABORT,'receipt_schedule_scope_immutable'); END;
-- A new schedule or cancelled match invalidates the old timing projection, not its history.
CREATE TRIGGER completion_schedule_changed AFTER UPDATE OF schedule_version,scheduled_start_at,status ON matches
 WHEN NEW.schedule_version IS NOT OLD.schedule_version OR NEW.scheduled_start_at IS NOT OLD.scheduled_start_at OR NEW.status='cancelled' AND OLD.status<>'cancelled'
 BEGIN
 UPDATE match_replay_submissions SET submission_deadline_at=NULL,deadline_source=NULL,timing_status='undetermined'
 WHERE league_id=NEW.league_id AND match_id=NEW.match_id AND (submission_deadline_at IS NOT NULL OR deadline_source IS NOT NULL OR timing_status<>'undetermined');
 END;
CREATE INDEX idx_match_receipts_schedule ON match_replay_submissions(league_id,match_id,receipt_schedule_version,credited_franchise_key);
-- Old unscoped timing projections are not authoritative for a current schedule.
UPDATE match_replay_submissions SET submission_deadline_at=NULL,deadline_source=NULL,timing_status='undetermined'
 WHERE receipt_schedule_version IS NULL AND (submission_deadline_at IS NOT NULL OR deadline_source IS NOT NULL OR timing_status<>'undetermined');
