-- Latest device-bound recorder check only, not historical player presence.
ALTER TABLE recorder_devices ADD COLUMN instance_checked_at INTEGER;
ALTER TABLE recorder_devices ADD COLUMN instance_version TEXT;
ALTER TABLE recorder_devices ADD COLUMN instance_account_match TEXT;
