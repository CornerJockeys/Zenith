-- Human observations never overwrite a transport outcome or domain event.
CREATE TABLE discord_delivery_reconciliations (
 reconciliation_id TEXT PRIMARY KEY,
 league_id TEXT NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('operational','competition_test','ops_action','worker_test')),
 destination_key TEXT NOT NULL,
 attempt_id TEXT NOT NULL,
 observed_state TEXT NOT NULL,
 started_at INTEGER NOT NULL,
 completed_at INTEGER,
 attempts INTEGER NOT NULL CHECK(attempts>0),
 channel_id TEXT NOT NULL,
 disposition TEXT NOT NULL CHECK(disposition IN ('message_found','not_found','closed_no_retry')),
 observed_message_id TEXT,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 CHECK((disposition='message_found' AND observed_message_id IS NOT NULL) OR (disposition!='message_found' AND observed_message_id IS NULL)),
 UNIQUE(league_id,source,destination_key,attempt_id,observed_state,started_at,attempts)
);
CREATE INDEX idx_discord_reconciliation_attempt ON discord_delivery_reconciliations(league_id,source,destination_key,attempt_id);
CREATE TRIGGER discord_delivery_reconciliation_no_update BEFORE UPDATE ON discord_delivery_reconciliations
BEGIN SELECT RAISE(ABORT,'destination_reconciliation_immutable'); END;
CREATE TRIGGER discord_delivery_reconciliation_no_delete BEFORE DELETE ON discord_delivery_reconciliations
BEGIN SELECT RAISE(ABORT,'destination_reconciliation_immutable'); END;
