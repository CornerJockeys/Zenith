-- Extend the existing one-way action journal without rewriting receipts.
ALTER TABLE discord_service_destination_actions ADD COLUMN panel_operation TEXT CHECK(panel_operation IN ('adopt','retire'));
ALTER TABLE discord_service_destination_actions ADD COLUMN target_channel_id TEXT;
ALTER TABLE discord_service_destination_actions ADD COLUMN target_message_id TEXT;
CREATE TRIGGER discord_service_panel_action_shape BEFORE INSERT ON discord_service_destination_actions
WHEN NOT ((NEW.panel_operation IS NULL AND NEW.target_channel_id IS NULL AND NEW.target_message_id IS NULL)
 OR (NEW.kind='panel' AND NEW.panel_operation IS NOT NULL AND NEW.target_channel_id IS NOT NULL AND NEW.target_message_id IS NOT NULL AND (NEW.panel_operation='retire' OR NEW.target_channel_id=NEW.channel_id)))
BEGIN SELECT RAISE(ABORT,'destination_action_invalid'); END;
CREATE TRIGGER discord_service_panel_action_immutable BEFORE UPDATE ON discord_service_destination_actions
WHEN NEW.panel_operation IS NOT OLD.panel_operation OR NEW.target_channel_id IS NOT OLD.target_channel_id OR NEW.target_message_id IS NOT OLD.target_message_id
 OR (NEW.state='sent' AND NEW.panel_operation IS NOT NULL AND NEW.message_id IS NOT NEW.target_message_id)
BEGIN SELECT RAISE(ABORT,'destination_action_immutable'); END;
CREATE INDEX idx_discord_panel_history ON discord_service_destination_actions(league_id,destination_key,kind,state,channel_id,requested_at);
