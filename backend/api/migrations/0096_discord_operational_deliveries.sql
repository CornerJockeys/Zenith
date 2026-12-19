-- Durable transport boundary; existing domain outboxes remain authoritative.
CREATE TABLE discord_operational_deliveries (
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL CHECK(destination_key IN ('scheduling','match_day','recordings','results','ncp')),
 delivery_key TEXT NOT NULL,
 channel_id TEXT NOT NULL,
 application_id TEXT NOT NULL,
 route_scope TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('sending','sent','retry','failed','uncertain','skipped')),
 attempt_token TEXT NOT NULL,
 attempts INTEGER NOT NULL CHECK(attempts>0),
 attempted_at INTEGER NOT NULL,
 completed_at INTEGER,
 message_id TEXT,
 PRIMARY KEY(league_id,destination_key,delivery_key)
);
CREATE INDEX idx_discord_operational_delivery_review ON discord_operational_deliveries(league_id,state,attempted_at);
