-- Personal history starts from a linked actor's registered sessions, not receipts.
CREATE INDEX idx_scrim_intake_participant_history
 ON scrim_intake_participants(league_id,tmid_number,scrim_id);
