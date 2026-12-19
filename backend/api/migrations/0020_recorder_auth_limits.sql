CREATE TABLE recorder_auth_limits (
 league_id TEXT NOT NULL,
 route_key TEXT NOT NULL,
 source_hash TEXT NOT NULL,
 window_start INTEGER NOT NULL,
 attempts INTEGER NOT NULL CHECK(attempts>0),
 PRIMARY KEY(league_id,route_key,source_hash,window_start)
);
CREATE INDEX idx_recorder_auth_limits_expiry ON recorder_auth_limits(window_start);
