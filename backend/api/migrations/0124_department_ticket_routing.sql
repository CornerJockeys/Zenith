ALTER TABLE tickets ADD COLUMN routing_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN pending_tag TEXT CHECK(pending_tag IS NULL OR pending_tag IN ('general','dev','moderation','mapping','media','numbers','events'));
ALTER TABLE tickets ADD COLUMN routing_token TEXT;
ALTER TABLE tickets ADD COLUMN routing_lease_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN routing_actor_discord_id TEXT;
CREATE TRIGGER department_ticket_transfer_guard BEFORE UPDATE OF tag ON tickets
WHEN NEW.tag<>OLD.tag AND (OLD.pending_tag IS NULL OR NEW.tag<>OLD.pending_tag OR NEW.routing_revision<>OLD.routing_revision+1 OR NEW.pending_tag IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'invalid_ticket_transfer'); END;
CREATE TRIGGER department_ticket_transfer_commit AFTER UPDATE OF tag ON tickets
WHEN NEW.tag<>OLD.tag
BEGIN
 UPDATE staff_inbox_items SET owner_department=NEW.tag, status='open', claimed_by_tmid_number=NULL, claimed_at=NULL,
 waiting_reason=NULL, resolution_note=NULL, resolved_by_tmid_number=NULL,resolved_at=NULL,
 title='Ticket #'||NEW.ticket_number||' — '||CASE NEW.tag WHEN 'general' THEN 'General Staff' WHEN 'dev' THEN 'Dev' WHEN 'moderation' THEN 'Moderation' WHEN 'mapping' THEN 'Mapping' WHEN 'media' THEN 'Media' WHEN 'numbers' THEN 'Numbers (Stats)' ELSE 'Events' END,
 summary='Private Discord ticket.',updated_at=unixepoch()
 WHERE league_id=NEW.league_id AND item_id='ticket:'||NEW.ticket_number AND entity_type='ticket';
 INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_discord_user_id,source,request_json,result_json,created_at)
 VALUES(lower(hex(randomblob(16))),NEW.league_id,'ticket.department.transferred',unixepoch(),OLD.routing_actor_discord_id,'activity',
 json_object('ticketNumber',NEW.ticket_number,'from',OLD.tag,'to',NEW.tag),json_object('revision',NEW.routing_revision),unixepoch());
END;
CREATE TRIGGER department_ticket_close_guard BEFORE UPDATE OF status ON tickets
WHEN OLD.pending_tag IS NOT NULL AND NEW.status='closed'
BEGIN SELECT RAISE(ABORT,'ticket_transfer_pending'); END;

CREATE TRIGGER department_ticket_pending_inbox_guard BEFORE UPDATE ON staff_inbox_items
WHEN OLD.entity_type='ticket' AND EXISTS(SELECT 1 FROM tickets t WHERE t.league_id=OLD.league_id AND CAST(t.ticket_number AS TEXT)=OLD.entity_id AND t.pending_tag IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'ticket_transfer_pending'); END;
