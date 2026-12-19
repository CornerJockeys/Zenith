-- Retry only new, explicitly queued receipts; legacy evidence is not automatically changed.
ALTER TABLE match_replay_submissions ADD COLUMN recovery_due_at INTEGER;
ALTER TABLE match_replay_submissions ADD COLUMN recovery_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_replay_submissions ADD COLUMN recovery_lease TEXT;
CREATE INDEX idx_replay_recovery_due ON match_replay_submissions(league_id,recovery_due_at)
 WHERE recovery_due_at IS NOT NULL;
