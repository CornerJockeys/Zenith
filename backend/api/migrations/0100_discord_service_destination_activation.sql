-- Activation consumes an exact, fresh, verified OPS proof. The journal
-- and canonical pointer change atomically; neither a draft nor proof alone
-- can select a new active route.
CREATE TABLE discord_service_destination_activations (
 activation_id TEXT PRIMARY KEY,
 proof_id TEXT NOT NULL UNIQUE REFERENCES discord_service_destination_proofs(proof_id),
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL,
 previous_revision INTEGER NOT NULL CHECK(previous_revision>=0),
 revision INTEGER NOT NULL CHECK(revision>previous_revision),
 expected_active_json TEXT,
 guild_id TEXT NOT NULL,
 legacy_channel_id TEXT,
 channel_id TEXT,
 mode TEXT NOT NULL CHECK(mode IN ('legacy','disabled','assigned')),
 ops_application_id TEXT NOT NULL,
 worker_application_id TEXT,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 UNIQUE(league_id,destination_key,revision),
 FOREIGN KEY(league_id,destination_key,revision) REFERENCES discord_service_destination_drafts(league_id,destination_key,revision),
 CHECK((destination_key='registration_log' AND worker_application_id IS NULL) OR (destination_key!='registration_log' AND worker_application_id IS NOT NULL)),
 CHECK(mode!='disabled' OR channel_id IS NULL)
);
CREATE TRIGGER discord_service_activation_cas BEFORE INSERT ON discord_service_destination_activations
WHEN NEW.revision IS NOT (SELECT MAX(revision) FROM discord_service_destination_drafts WHERE league_id=NEW.league_id AND destination_key=NEW.destination_key)
 OR NEW.expected_active_json IS NOT (SELECT setting_json FROM league_settings WHERE league_id=NEW.league_id AND setting_key='discord.service_destination.active.'||NEW.destination_key)
 OR NEW.previous_revision IS NOT COALESCE((SELECT CASE WHEN json_valid(setting_json) THEN CASE WHEN json_type(setting_json)='integer' THEN json_extract(setting_json,'$') ELSE -1 END ELSE -1 END FROM league_settings WHERE league_id=NEW.league_id AND setting_key='discord.service_destination.active.'||NEW.destination_key),0)
 OR NOT EXISTS(SELECT 1 FROM discord_service_destination_drafts d WHERE d.league_id=NEW.league_id AND d.destination_key=NEW.destination_key AND d.revision=NEW.revision AND d.guild_id=NEW.guild_id AND d.legacy_channel_id IS NEW.legacy_channel_id AND d.mode=NEW.mode AND NEW.channel_id IS CASE d.mode WHEN 'assigned' THEN d.channel_id WHEN 'legacy' THEN d.legacy_channel_id ELSE NULL END)
 OR NOT EXISTS(SELECT 1 FROM discord_service_destination_proofs p WHERE p.proof_id=NEW.proof_id AND p.league_id=NEW.league_id AND p.destination_key=NEW.destination_key AND p.revision=NEW.revision AND p.guild_id=NEW.guild_id AND p.channel_id IS NEW.channel_id AND p.mode=NEW.mode AND p.ops_application_id=NEW.ops_application_id AND p.actor_tmid_number=NEW.actor_tmid_number AND p.state='verified' AND p.completed_at<=NEW.recorded_at AND p.expires_at>NEW.recorded_at)
BEGIN SELECT RAISE(ABORT,'destination_revision_conflict'); END;
CREATE TRIGGER discord_service_activation_apply AFTER INSERT ON discord_service_destination_activations
BEGIN
 INSERT INTO league_settings(league_id,setting_key,setting_json,updated_by_tmid_number,updated_at)
 VALUES(NEW.league_id,'discord.service_destination.active.'||NEW.destination_key,CAST(NEW.revision AS TEXT),NEW.actor_tmid_number,NEW.recorded_at)
 ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json,updated_by_tmid_number=excluded.updated_by_tmid_number,updated_at=excluded.updated_at;
END;
CREATE TRIGGER discord_service_activation_no_update BEFORE UPDATE ON discord_service_destination_activations
BEGIN SELECT RAISE(ABORT,'destination_activation_immutable'); END;
CREATE TRIGGER discord_service_activation_no_delete BEFORE DELETE ON discord_service_destination_activations
BEGIN SELECT RAISE(ABORT,'destination_activation_immutable'); END;
