-- Historical receipts did not record the transport or Discord actor.
ALTER TABLE scrim_recording_receipts ADD COLUMN submission_source TEXT NOT NULL DEFAULT 'unknown' CHECK(submission_source IN ('unknown','recorder','manual'));
ALTER TABLE scrim_recording_receipts ADD COLUMN submitting_discord_id TEXT;
CREATE TRIGGER scrim_receipt_provenance_insert BEFORE INSERT ON scrim_recording_receipts
WHEN (NEW.submission_source='unknown' AND NEW.submitting_discord_id IS NOT NULL) OR (NEW.submission_source<>'unknown' AND (NEW.submitting_discord_id IS NULL OR NOT EXISTS(SELECT 1 FROM player_records p WHERE p.league_id=NEW.league_id AND p.tmid_number=NEW.tmid_number AND p.discord_user_id=NEW.submitting_discord_id)))
BEGIN SELECT RAISE(ABORT,'scrim_receipt_provenance_invalid'); END;
CREATE TRIGGER scrim_receipt_provenance_immutable BEFORE UPDATE ON scrim_recording_receipts
WHEN NEW.submission_source IS NOT OLD.submission_source OR NEW.submitting_discord_id IS NOT OLD.submitting_discord_id
BEGIN SELECT RAISE(ABORT,'scrim_receipt_provenance_immutable'); END;
