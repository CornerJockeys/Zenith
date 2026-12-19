CREATE TABLE recorder_devices (
 league_id TEXT NOT NULL, device_id TEXT NOT NULL,
 discord_user_id TEXT NOT NULL, tmid_number INTEGER NOT NULL,
 tm_account_id TEXT NOT NULL, credential_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER,
 PRIMARY KEY(league_id,device_id),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE INDEX idx_recorder_devices_owner ON recorder_devices(league_id,discord_user_id,created_at);
