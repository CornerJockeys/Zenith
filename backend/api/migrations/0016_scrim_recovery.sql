ALTER TABLE scrim_recording_receipts ADD COLUMN recovery_due_at INTEGER;
ALTER TABLE scrim_recording_receipts ADD COLUMN recovery_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scrim_recording_receipts ADD COLUMN recovery_lease TEXT;
ALTER TABLE scrim_recording_receipts ADD COLUMN error_code TEXT;
CREATE INDEX idx_scrim_recovery_due ON scrim_recording_receipts(league_id,recovery_due_at,received_at) WHERE status='pending';
