-- Staged revision journal only; existing league_settings continues to route notices.
CREATE TABLE discord_destination_drafts (
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL CHECK(destination_key IN ('scheduling','match_day','recordings','results','ncp')),
 revision INTEGER NOT NULL CHECK(revision>0),
 mode TEXT NOT NULL CHECK(mode IN ('inherit','disabled','assigned')),
 channel_id TEXT,
 channel_name TEXT,
 application_id TEXT,
 legacy_channel_id TEXT,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,destination_key,revision),
 CHECK((mode='assigned' AND channel_id IS NOT NULL AND channel_name IS NOT NULL AND application_id IS NOT NULL) OR
 (mode!='assigned' AND channel_id IS NULL AND channel_name IS NULL AND application_id IS NULL))
);
CREATE TRIGGER discord_destination_draft_cas BEFORE INSERT ON discord_destination_drafts
WHEN NEW.revision<>COALESCE((SELECT MAX(revision) FROM discord_destination_drafts WHERE league_id=NEW.league_id AND destination_key=NEW.destination_key),0)+1
BEGIN SELECT RAISE(ABORT,'destination_revision_conflict'); END;
CREATE TRIGGER discord_destination_draft_no_update BEFORE UPDATE ON discord_destination_drafts
BEGIN SELECT RAISE(ABORT,'destination_draft_immutable'); END;
CREATE TRIGGER discord_destination_draft_no_delete BEFORE DELETE ON discord_destination_drafts
BEGIN SELECT RAISE(ABORT,'destination_draft_immutable'); END;
