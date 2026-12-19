-- Isolated development-queue command delivery ledger.
-- A claimed command is never automatically re-executed: a coordinator crash
-- may occur after its queue transaction commits but before its result is saved.
-- Staff must inspect ambiguous claims before any manual resolution.
CREATE TABLE development_command_receipts (
 league_id TEXT NOT NULL,
 request_id UUID NOT NULL,
 discord_user_id TEXT NOT NULL CHECK(discord_user_id ~ '^[0-9]{17,20}$'),
 player_id TEXT NOT NULL CHECK(player_id ~ '^TM[1-9][0-9]*$'),
 action TEXT NOT NULL CHECK(action IN ('join','leave','retry','checkin')),
 queue_key TEXT,
 state TEXT NOT NULL DEFAULT 'claimed' CHECK(state IN ('claimed','completed')),
 response_json JSONB,
 claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ,
 PRIMARY KEY(league_id,request_id),
 CHECK((action IN ('join','leave','retry') AND queue_key IS NOT NULL) OR (action='checkin' AND queue_key IS NULL)),
 CHECK((state='claimed' AND completed_at IS NULL AND response_json IS NULL) OR
       (state='completed' AND completed_at IS NOT NULL AND jsonb_typeof(response_json)='object'))
);
-- No update of ownership, action, scope or terminal results is permitted.
CREATE FUNCTION protect_development_command_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'development_command_receipt_immutable'; END IF;
 IF NEW.league_id IS DISTINCT FROM OLD.league_id OR
 NEW.request_id IS DISTINCT FROM OLD.request_id OR
 NEW.discord_user_id IS DISTINCT FROM OLD.discord_user_id OR
 NEW.player_id IS DISTINCT FROM OLD.player_id OR
 NEW.action IS DISTINCT FROM OLD.action OR
 NEW.queue_key IS DISTINCT FROM OLD.queue_key OR
 NEW.claimed_at IS DISTINCT FROM OLD.claimed_at OR
 OLD.state='completed' OR
 (OLD.state='claimed' AND (NEW.state<>'completed' OR NEW.response_json IS NULL OR NEW.completed_at IS NULL))
 THEN RAISE EXCEPTION 'development_command_receipt_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER development_command_receipt_immutable
 BEFORE UPDATE OR DELETE ON development_command_receipts
 FOR EACH ROW EXECUTE FUNCTION protect_development_command_receipt();
