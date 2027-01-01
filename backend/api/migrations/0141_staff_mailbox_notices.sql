-- New Staff Inbox mail only. Existing items are not replayed.
CREATE TABLE staff_mailbox_notices (
  notice_id INTEGER PRIMARY KEY AUTOINCREMENT,
  league_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  queued_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','retry','sending','sent','failed','uncertain')),
  next_attempt_at INTEGER NOT NULL,
  attempted_at INTEGER,
  attempt_token TEXT,
  message_id TEXT,
  last_error TEXT
);
CREATE INDEX idx_staff_mailbox_notices_due
  ON staff_mailbox_notices(league_id,state,next_attempt_at,notice_id);
CREATE TRIGGER queue_staff_mailbox_notice
AFTER INSERT ON staff_inbox_items
WHEN NEW.league_id='Zenith' AND NEW.status='open'
BEGIN
  INSERT INTO staff_mailbox_notices(league_id,item_id,queued_at,next_attempt_at)
  VALUES (NEW.league_id,NEW.item_id,NEW.created_at,NEW.created_at);
END;
-- A resubmission can reopen an existing inbox item using an upsert.
CREATE TRIGGER queue_reopened_staff_mailbox_notice
AFTER UPDATE OF status ON staff_inbox_items
WHEN NEW.league_id='Zenith' AND NEW.status='open' AND OLD.status IN ('waiting','resolved')
BEGIN
  INSERT INTO staff_mailbox_notices(league_id,item_id,queued_at,next_attempt_at)
  VALUES (NEW.league_id,NEW.item_id,NEW.updated_at,NEW.updated_at);
END;
