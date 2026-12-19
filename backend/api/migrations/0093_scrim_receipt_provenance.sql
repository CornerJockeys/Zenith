-- Historical receipts did not record transport or username. This migration is not commissioned.
ALTER TABLE scrim_recording_receipts ADD COLUMN submission_source TEXT NOT NULL DEFAULT 'unknown' CHECK(submission_source IN ('unknown','recorder','manual'));
ALTER TABLE scrim_recording_receipts ADD COLUMN submitting_username TEXT CHECK(submitting_username IS NULL OR length(submitting_username) BETWEEN 1 AND 128);
CREATE TRIGGER scrim_receipt_provenance_insert BEFORE INSERT ON scrim_recording_receipts
WHEN NEW.submission_source='unknown' AND NEW.submitting_username IS NOT NULL
BEGIN SELECT RAISE(ABORT,'scrim_receipt_provenance_invalid'); END;
CREATE TRIGGER scrim_receipt_provenance_immutable BEFORE UPDATE ON scrim_recording_receipts
WHEN NEW.submission_source IS NOT OLD.submission_source OR NEW.submitting_username IS NOT OLD.submitting_username
BEGIN SELECT RAISE(ABORT,'scrim_receipt_provenance_immutable'); END;
