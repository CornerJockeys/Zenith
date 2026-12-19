-- IE2c.1: staged intents for purpose-specific legacy destinations.
-- These records are never read by delivery consumers as active configuration.
CREATE TABLE discord_service_destination_drafts (
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 mode TEXT NOT NULL CHECK(mode IN ('legacy','disabled','assigned')),
 channel_id TEXT,
 guild_id TEXT NOT NULL,
 legacy_channel_id TEXT,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,destination_key,revision),
 CHECK((mode='assigned' AND channel_id IS NOT NULL) OR (mode!='assigned' AND channel_id IS NULL))
);
CREATE TRIGGER discord_service_destination_draft_cas BEFORE INSERT ON discord_service_destination_drafts
WHEN NEW.revision<>COALESCE((SELECT MAX(revision) FROM discord_service_destination_drafts WHERE league_id=NEW.league_id AND destination_key=NEW.destination_key),0)+1
BEGIN SELECT RAISE(ABORT,'destination_revision_conflict'); END;
CREATE TRIGGER discord_service_destination_draft_no_update BEFORE UPDATE ON discord_service_destination_drafts
BEGIN SELECT RAISE(ABORT,'destination_draft_immutable'); END;
CREATE TRIGGER discord_service_destination_draft_no_delete BEFORE DELETE ON discord_service_destination_drafts
BEGIN SELECT RAISE(ABORT,'destination_draft_immutable'); END;
