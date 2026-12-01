-- Worker-only neutral service tests; retain every attempt, including lost
-- responses. No domain outbox events and no automatic retries.
CREATE TABLE discord_worker_service_tests (
 test_id TEXT PRIMARY KEY,
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 route_scope TEXT NOT NULL,
 guild_id TEXT NOT NULL,
 channel_id TEXT NOT NULL,
 application_id TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 requested_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('sending','sent','failed','uncertain','skipped')),
 completed_at INTEGER,
 message_id TEXT,
 CHECK((state='sent' AND message_id IS NOT NULL) OR (state!='sent' AND message_id IS NULL)),
 CHECK((state='sending' AND completed_at IS NULL) OR (state!='sending' AND completed_at IS NOT NULL)),
 FOREIGN KEY(league_id,destination_key,revision) REFERENCES discord_service_destination_activations(league_id,destination_key,revision)
);
CREATE INDEX idx_discord_worker_service_tests_review ON discord_worker_service_tests(league_id,state,requested_at);
CREATE TRIGGER discord_worker_service_test_transition BEFORE UPDATE ON discord_worker_service_tests
WHEN OLD.state!='sending' OR NEW.state NOT IN ('sent','failed','uncertain','skipped') OR NEW.test_id IS NOT OLD.test_id OR NEW.league_id IS NOT OLD.league_id OR NEW.destination_key IS NOT OLD.destination_key OR NEW.revision IS NOT OLD.revision OR NEW.route_scope IS NOT OLD.route_scope OR NEW.guild_id IS NOT OLD.guild_id OR NEW.channel_id IS NOT OLD.channel_id OR NEW.application_id IS NOT OLD.application_id OR NEW.actor_tmid_number IS NOT OLD.actor_tmid_number OR NEW.requested_at IS NOT OLD.requested_at
BEGIN SELECT RAISE(ABORT,'destination_action_immutable'); END;
CREATE TRIGGER discord_worker_service_test_no_delete BEFORE DELETE ON discord_worker_service_tests
BEGIN SELECT RAISE(ABORT,'destination_action_immutable'); END;
