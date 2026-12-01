-- Explicit admin actions are single-attempt, never automatically replayed.
CREATE TABLE discord_service_destination_actions (
 action_id TEXT PRIMARY KEY,
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 route_scope TEXT NOT NULL,
 guild_id TEXT NOT NULL,
 channel_id TEXT NOT NULL,
 application_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('test','panel')),
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 requested_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>requested_at),
 state TEXT NOT NULL CHECK(state IN ('queued','claimed','sent','failed','uncertain','skipped')),
 claimed_at INTEGER,
 completed_at INTEGER,
 message_id TEXT,
 CHECK(kind!='panel' OR destination_key='ticket_parent'),
 CHECK((state='sent' AND message_id IS NOT NULL) OR (state!='sent' AND message_id IS NULL)),
 CHECK((state='queued' AND claimed_at IS NULL AND completed_at IS NULL) OR (state='claimed' AND claimed_at IS NOT NULL AND completed_at IS NULL) OR (state IN ('sent','failed','uncertain','skipped') AND completed_at IS NOT NULL)),
 FOREIGN KEY(league_id,destination_key,revision) REFERENCES discord_service_destination_activations(league_id,destination_key,revision)
);
CREATE INDEX idx_discord_service_actions_poll ON discord_service_destination_actions(league_id,state,expires_at,requested_at);
CREATE TRIGGER discord_service_action_transition BEFORE UPDATE ON discord_service_destination_actions
WHEN NEW.action_id IS NOT OLD.action_id OR NEW.league_id IS NOT OLD.league_id OR NEW.destination_key IS NOT OLD.destination_key OR NEW.revision IS NOT OLD.revision OR NEW.route_scope IS NOT OLD.route_scope OR NEW.guild_id IS NOT OLD.guild_id OR NEW.channel_id IS NOT OLD.channel_id OR NEW.application_id IS NOT OLD.application_id OR NEW.kind IS NOT OLD.kind OR NEW.actor_tmid_number IS NOT OLD.actor_tmid_number OR NEW.requested_at IS NOT OLD.requested_at OR NEW.expires_at IS NOT OLD.expires_at
 OR NOT ((OLD.state='queued' AND NEW.state IN ('claimed','skipped')) OR (OLD.state='claimed' AND NEW.state IN ('sent','failed','uncertain','skipped') AND NEW.claimed_at IS OLD.claimed_at))
BEGIN SELECT RAISE(ABORT,'destination_action_immutable'); END;
CREATE TRIGGER discord_service_action_no_delete BEFORE DELETE ON discord_service_destination_actions
BEGIN SELECT RAISE(ABORT,'destination_action_immutable'); END;
