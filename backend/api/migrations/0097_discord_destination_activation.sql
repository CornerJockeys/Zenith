-- Insert-only activation journal; trigger checks the displayed generation and
-- changes the canonical setting within the same SQLite statement.
CREATE TABLE discord_destination_activations (
 activation_id TEXT PRIMARY KEY,
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL,
 previous_revision INTEGER NOT NULL CHECK(previous_revision>=0),
 revision INTEGER NOT NULL CHECK(revision>previous_revision),
 expected_active_json TEXT,
 expected_scheduling_json TEXT,
 expected_legacy_json TEXT,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 FOREIGN KEY(league_id,destination_key,revision) REFERENCES discord_destination_drafts(league_id,destination_key,revision)
);
CREATE TRIGGER discord_destination_activation_cas BEFORE INSERT ON discord_destination_activations
WHEN NEW.revision IS NOT (SELECT MAX(revision) FROM discord_destination_drafts WHERE league_id=NEW.league_id AND destination_key=NEW.destination_key)
 OR NEW.expected_active_json IS NOT (SELECT setting_json FROM league_settings WHERE league_id=NEW.league_id AND setting_key='discord.destination.active.'||NEW.destination_key)
 OR NEW.previous_revision IS NOT COALESCE((SELECT CASE WHEN json_valid(setting_json) THEN CASE WHEN json_type(setting_json)='integer' THEN json_extract(setting_json,'$') ELSE -1 END ELSE -1 END FROM league_settings WHERE league_id=NEW.league_id AND setting_key='discord.destination.active.'||NEW.destination_key),0)
 OR NEW.expected_scheduling_json IS NOT (SELECT setting_json FROM league_settings WHERE league_id=NEW.league_id AND setting_key='discord.destination.active.scheduling')
 OR NEW.expected_legacy_json IS NOT (SELECT setting_json FROM league_settings WHERE league_id=NEW.league_id AND setting_key='discord.channel.scheduling')
BEGIN SELECT RAISE(ABORT,'destination_revision_conflict'); END;
CREATE TRIGGER discord_destination_activation_apply AFTER INSERT ON discord_destination_activations
BEGIN
 INSERT INTO league_settings(league_id,setting_key,setting_json,updated_by_tmid_number,updated_at)
 VALUES(NEW.league_id,'discord.destination.active.'||NEW.destination_key,CAST(NEW.revision AS TEXT),NEW.actor_tmid_number,NEW.recorded_at)
 ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json,updated_by_tmid_number=excluded.updated_by_tmid_number,updated_at=excluded.updated_at;
END;
CREATE TRIGGER discord_destination_activation_no_update BEFORE UPDATE ON discord_destination_activations
BEGIN SELECT RAISE(ABORT,'destination_activation_immutable'); END;
CREATE TRIGGER discord_destination_activation_no_delete BEFORE DELETE ON discord_destination_activations
BEGIN SELECT RAISE(ABORT,'destination_activation_immutable'); END;

CREATE TABLE discord_destination_test_attempts (
 test_id TEXT PRIMARY KEY,
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL CHECK(destination_key IN ('scheduling','match_day','recordings','results','ncp')),
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 route_scope TEXT NOT NULL,
 channel_id TEXT NOT NULL,
 requested_at INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('requested','sent','failed','uncertain','skipped','retry')),
 completed_at INTEGER
);
CREATE INDEX idx_discord_destination_tests_rate ON discord_destination_test_attempts(league_id,requested_at);
