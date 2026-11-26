CREATE TABLE scrim_plan_reservations (
 scrim_id TEXT PRIMARY KEY REFERENCES scrim_sessions(id),
 season_id TEXT NOT NULL, queue_key TEXT NOT NULL,
 policy TEXT NOT NULL CHECK(policy='development'),
 plan_json JSONB NOT NULL CHECK(jsonb_typeof(plan_json)='object'),
 plan_sha256 TEXT CHECK(plan_sha256 ~ '^[a-f0-9]{64}$'),
 registered_at TIMESTAMPTZ, cancelled_at TIMESTAMPTZ,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_error TEXT,
 CHECK((plan_sha256 IS NULL)=(registered_at IS NULL))
);
CREATE INDEX scrim_plan_reservations_due ON scrim_plan_reservations(next_attempt_at) WHERE cancelled_at IS NULL;
CREATE FUNCTION protect_scrim_plan_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'scrim_plan_reservation_immutable'; END IF;
 IF NEW.scrim_id IS DISTINCT FROM OLD.scrim_id OR NEW.season_id IS DISTINCT FROM OLD.season_id
 OR NEW.queue_key IS DISTINCT FROM OLD.queue_key OR NEW.policy IS DISTINCT FROM OLD.policy
 OR NEW.plan_json IS DISTINCT FROM OLD.plan_json
 OR (OLD.plan_sha256 IS NOT NULL AND NEW.plan_sha256 IS DISTINCT FROM OLD.plan_sha256)
 OR (OLD.registered_at IS NOT NULL AND NEW.registered_at IS DISTINCT FROM OLD.registered_at)
 OR (OLD.cancelled_at IS NOT NULL AND NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at)
 THEN RAISE EXCEPTION 'scrim_plan_reservation_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER scrim_plan_reservation_immutable BEFORE UPDATE OR DELETE ON scrim_plan_reservations FOR EACH ROW EXECUTE FUNCTION protect_scrim_plan_reservation();
