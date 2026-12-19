-- Explicit central whitelist; an absent configuration grants no authorization.
CREATE TABLE recorder_room_whitelist(
 league_id TEXT NOT NULL,server_login TEXT NOT NULL,room_name TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),updated_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,server_login)
);
CREATE TABLE recorder_map_whitelist(
 league_id TEXT NOT NULL,map_id TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),
 PRIMARY KEY(league_id,map_id),
 FOREIGN KEY(league_id,map_id) REFERENCES league_maps(league_id,map_id)
);
-- Latest observation only. No historical presence log.
CREATE TABLE recorder_room_presence(
 league_id TEXT NOT NULL,device_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,
 server_login TEXT NOT NULL,map_uid TEXT,recording INTEGER NOT NULL CHECK(recording IN(0,1)),
 observed_accounts_json TEXT,seen_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,device_id),
 FOREIGN KEY(league_id,device_id) REFERENCES recorder_devices(league_id,device_id)
);
CREATE INDEX idx_recorder_room_presence_room ON recorder_room_presence(league_id,server_login,seen_at);
