-- Short-lived validation request for one immutable staged service route.
-- This migration does not select an active revision or authorize delivery.
CREATE TABLE discord_service_destination_proofs (
 proof_id TEXT PRIMARY KEY,
 league_id TEXT NOT NULL,
 destination_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 guild_id TEXT NOT NULL,
 channel_id TEXT,
 mode TEXT NOT NULL CHECK(mode IN ('legacy','disabled','assigned')),
 ops_application_id TEXT NOT NULL,
 actor_tmid_number INTEGER NOT NULL CHECK(actor_tmid_number>0),
 requested_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>requested_at),
 state TEXT NOT NULL CHECK(state IN ('pending','verified','rejected')),
 completed_at INTEGER,
 CHECK((state='pending' AND completed_at IS NULL) OR (state!='pending' AND completed_at IS NOT NULL)),
 FOREIGN KEY(league_id,destination_key,revision) REFERENCES discord_service_destination_drafts(league_id,destination_key,revision)
);
CREATE INDEX idx_discord_service_proof_pending ON discord_service_destination_proofs(league_id,state,expires_at,requested_at);
CREATE INDEX idx_discord_service_proof_revision ON discord_service_destination_proofs(league_id,destination_key,revision,requested_at);
CREATE TRIGGER discord_service_proof_immutable BEFORE UPDATE ON discord_service_destination_proofs
WHEN OLD.state!='pending' OR NEW.state NOT IN ('verified','rejected') OR NEW.proof_id IS NOT OLD.proof_id OR NEW.league_id IS NOT OLD.league_id OR NEW.destination_key IS NOT OLD.destination_key OR NEW.revision IS NOT OLD.revision OR NEW.guild_id IS NOT OLD.guild_id OR NEW.channel_id IS NOT OLD.channel_id OR NEW.mode IS NOT OLD.mode OR NEW.ops_application_id IS NOT OLD.ops_application_id OR NEW.actor_tmid_number IS NOT OLD.actor_tmid_number OR NEW.requested_at IS NOT OLD.requested_at OR NEW.expires_at IS NOT OLD.expires_at OR NEW.completed_at<OLD.requested_at OR NEW.completed_at>=OLD.expires_at
BEGIN SELECT RAISE(ABORT,'destination_proof_immutable'); END;
CREATE TRIGGER discord_service_proof_no_delete BEFORE DELETE ON discord_service_destination_proofs
BEGIN SELECT RAISE(ABORT,'destination_proof_immutable'); END;
