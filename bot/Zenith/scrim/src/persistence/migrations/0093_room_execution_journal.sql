-- Room provider writes are not transactional with PostgreSQL.
ALTER TABLE room_provisioning_plans DROP CONSTRAINT room_provisioning_plans_status_check;
ALTER TABLE room_provisioning_plans ADD CONSTRAINT room_provisioning_plans_status_check CHECK(status IN ('planned','provisioning','ready','active','completed','deactivated','failed','fallback','uncertain'));
CREATE TABLE room_execution_journal(
 journal_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 plan_id TEXT NOT NULL, league_id TEXT NOT NULL, aggregate_id TEXT NOT NULL,
 state TEXT NOT NULL, provider TEXT, provider_api_room_id TEXT, provider_internal_room_id TEXT,
 recorded_at TIMESTAMPTZ NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('legacy_snapshot','transition'))
);
CREATE INDEX room_execution_journal_plan ON room_execution_journal(plan_id,journal_id);
INSERT INTO room_execution_journal(plan_id,league_id,aggregate_id,state,provider,provider_api_room_id,provider_internal_room_id,recorded_at,origin)
 SELECT plan_id,league_id,aggregate_id,status,provider,provider_api_room_id,provider_internal_room_id,updated_at,'legacy_snapshot' FROM room_provisioning_plans;
CREATE FUNCTION protect_room_execution_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'room_execution_journal_immutable'; END $$;
CREATE TRIGGER room_execution_journal_immutable BEFORE UPDATE OR DELETE ON room_execution_journal FOR EACH ROW EXECUTE FUNCTION protect_room_execution_journal();
CREATE FUNCTION journal_room_execution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.plan_id IS DISTINCT FROM OLD.plan_id OR NEW.plan_json IS DISTINCT FROM OLD.plan_json OR NEW.league_id IS DISTINCT FROM OLD.league_id OR NEW.aggregate_id IS DISTINCT FROM OLD.aggregate_id OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.created_at IS DISTINCT FROM OLD.created_at
  OR (OLD.provider IS NOT NULL AND NEW.provider IS DISTINCT FROM OLD.provider)
  OR (OLD.provider_api_room_id IS NOT NULL AND NEW.provider_api_room_id IS DISTINCT FROM OLD.provider_api_room_id)
  OR (OLD.provider_internal_room_id IS NOT NULL AND NEW.provider_internal_room_id IS DISTINCT FROM OLD.provider_internal_room_id)
  THEN RAISE EXCEPTION 'room_execution_identity_immutable'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
   (OLD.status='planned' AND NEW.status='provisioning') OR
   (OLD.status='provisioning' AND NEW.status IN('ready','failed','uncertain')) OR
   (OLD.status='uncertain' AND NEW.status='provisioning' AND OLD.provider_api_room_id IS NOT NULL) OR
   (OLD.status='ready' AND NEW.status IN('active','completed','deactivated','uncertain')) OR
   (OLD.status='active' AND NEW.status IN('completed','deactivated','uncertain')) OR
   (OLD.status='completed' AND NEW.status IN('deactivated','uncertain'))
  ) THEN RAISE EXCEPTION 'room_execution_transition_invalid'; END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.provider IS NOT DISTINCT FROM OLD.provider AND NEW.provider_api_room_id IS NOT DISTINCT FROM OLD.provider_api_room_id AND NEW.provider_internal_room_id IS NOT DISTINCT FROM OLD.provider_internal_room_id THEN RETURN NEW; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM room_execution_journal j WHERE j.plan_id=NEW.plan_id) THEN RAISE EXCEPTION 'room_execution_plan_reused'; END IF;
 END IF;
 INSERT INTO room_execution_journal(plan_id,league_id,aggregate_id,state,provider,provider_api_room_id,provider_internal_room_id,recorded_at,origin)
 VALUES(NEW.plan_id,NEW.league_id,NEW.aggregate_id,NEW.status,NEW.provider,NEW.provider_api_room_id,NEW.provider_internal_room_id,NEW.updated_at,'transition');
 RETURN NEW;
END $$;
CREATE TRIGGER room_execution_transition AFTER INSERT OR UPDATE ON room_provisioning_plans FOR EACH ROW EXECUTE FUNCTION journal_room_execution();
