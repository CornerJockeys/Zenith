-- Existing receipts retain legacy provenance; new receipts must explicitly establish credit.
ALTER TABLE match_replay_submissions ADD COLUMN provenance_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_replay_submissions ADD COLUMN submitting_tmid_number INTEGER;
ALTER TABLE match_replay_submissions ADD COLUMN credited_franchise_key TEXT;
ALTER TABLE match_replay_submissions ADD COLUMN submission_deadline_at INTEGER;
ALTER TABLE match_replay_submissions ADD COLUMN timing_status TEXT NOT NULL DEFAULT 'undetermined'
 CHECK(timing_status IN ('undetermined','within_window','late'));
ALTER TABLE match_replay_submissions ADD COLUMN deadline_source TEXT;
ALTER TABLE match_replay_submissions ADD COLUMN raw_archived_at INTEGER;
-- Actual completion is an independently established operational fact, not client upload metadata.
CREATE TABLE match_completion_observations (
 league_id TEXT NOT NULL, match_id TEXT NOT NULL,
 completed_at INTEGER NOT NULL CHECK(completed_at>0),
 source TEXT NOT NULL CHECK(source IN ('staff_verified','reconciled_recordings','trusted_room')),
 recorded_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(league_id,match_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id)
);
