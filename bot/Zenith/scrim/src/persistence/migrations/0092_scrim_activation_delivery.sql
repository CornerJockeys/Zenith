-- Immutable local activation fact, written in the activation transaction.
CREATE TABLE scrim_activation_delivery (
 scrim_id TEXT PRIMARY KEY REFERENCES scrim_plan_reservations(scrim_id),
 plan_sha256 TEXT NOT NULL CHECK(plan_sha256 ~ '^[a-f0-9]{64}$'),
 started_at TIMESTAMPTZ NOT NULL,
 confirmed_at TIMESTAMPTZ
);
CREATE FUNCTION protect_scrim_activation_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'scrim_activation_immutable'; END IF;
 IF NEW.scrim_id IS DISTINCT FROM OLD.scrim_id OR NEW.plan_sha256 IS DISTINCT FROM OLD.plan_sha256
 OR NEW.started_at IS DISTINCT FROM OLD.started_at OR (OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at)
 THEN RAISE EXCEPTION 'scrim_activation_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER scrim_activation_delivery_immutable BEFORE UPDATE OR DELETE ON scrim_activation_delivery FOR EACH ROW EXECUTE FUNCTION protect_scrim_activation_delivery();
