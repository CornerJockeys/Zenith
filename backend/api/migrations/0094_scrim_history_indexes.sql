-- Read-only participant history access paths; no new credit or result authority.
CREATE INDEX idx_scrim_history_participant ON scrim_intake_participants(league_id,tmid_number,scrim_id);
CREATE INDEX idx_scrim_history_receipt ON scrim_recording_receipts(league_id,scrim_id,status,archived_at);
