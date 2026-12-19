-- Forward only prospective scrim execution facts; historical snapshots and
-- raw creation checkpoints remain local evidence. No join credentials here.
CREATE VIEW scrim_room_assignment_delivery_candidates AS
 WITH mapped AS (
  SELECT j.journal_id,j.plan_id,j.league_id,j.aggregate_id,j.provider_api_room_id,j.provider_internal_room_id,p.plan_json,r.plan_sha256,r.season_id,
   CASE WHEN j.state='planned' THEN 'planned'
    WHEN j.state='provisioning' AND j.provider_api_room_id IS NULL THEN 'provisioning'
    WHEN j.state='ready' AND j.provider='nadeo-club' AND j.provider_api_room_id IS NOT NULL AND j.provider_internal_room_id IS NOT NULL THEN 'reported_ready'
    WHEN j.state IN('ready','uncertain','failed') THEN 'uncertain' END AS report_state
  FROM room_execution_journal j JOIN room_provisioning_plans p ON p.plan_id=j.plan_id AND p.league_id=j.league_id AND p.aggregate_id=j.aggregate_id
  JOIN scrim_sessions s ON s.id=j.aggregate_id AND s.league_id=j.league_id
  JOIN scrim_plan_reservations r ON r.scrim_id=s.id AND r.plan_sha256 IS NOT NULL AND r.registered_at IS NOT NULL AND r.cancelled_at IS NULL
  WHERE p.purpose='scrim' AND j.origin='transition' AND NOT EXISTS(SELECT 1 FROM room_execution_journal h WHERE h.plan_id=j.plan_id AND h.origin='legacy_snapshot')
   AND (j.provider IS NULL OR j.provider='nadeo-club')
 ), changes AS (
  SELECT *,lag(report_state) OVER w AS previous_state,lag(provider_api_room_id) OVER w AS previous_api,lag(provider_internal_room_id) OVER w AS previous_internal
  FROM mapped WHERE report_state IS NOT NULL WINDOW w AS(PARTITION BY plan_id ORDER BY journal_id)
 ), events AS (
  SELECT * FROM changes WHERE report_state IS DISTINCT FROM previous_state OR provider_api_room_id IS DISTINCT FROM previous_api OR provider_internal_room_id IS DISTINCT FROM previous_internal
 )
 SELECT journal_id,plan_id,league_id,aggregate_id,plan_json,plan_sha256,season_id,report_state,provider_api_room_id,provider_internal_room_id,
  row_number() OVER w AS report_revision,lag(journal_id) OVER w AS previous_journal_id
 FROM events WINDOW w AS(PARTITION BY plan_id ORDER BY journal_id);
CREATE TABLE room_assignment_delivery(
 journal_id BIGINT PRIMARY KEY REFERENCES room_execution_journal(journal_id),
 league_id TEXT NOT NULL,session_id TEXT NOT NULL,season_id TEXT NOT NULL,
 request_id TEXT NOT NULL UNIQUE,report_revision INTEGER NOT NULL CHECK(report_revision>0),
 request_json JSONB NOT NULL CHECK(jsonb_typeof(request_json)='object'),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 last_error TEXT,acknowledged_at TIMESTAMPTZ,
 CHECK(request_json->>'requestId'=request_id),
 CHECK((request_json->>'expectedRevision')::int=report_revision-1)
);
CREATE INDEX room_assignment_delivery_due ON room_assignment_delivery(league_id,next_attempt_at,journal_id) WHERE acknowledged_at IS NULL;
CREATE FUNCTION protect_room_assignment_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'room_assignment_delivery_immutable'; END IF;
 IF NEW.journal_id IS DISTINCT FROM OLD.journal_id OR NEW.league_id IS DISTINCT FROM OLD.league_id OR NEW.session_id IS DISTINCT FROM OLD.session_id
 OR NEW.season_id IS DISTINCT FROM OLD.season_id OR NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.report_revision IS DISTINCT FROM OLD.report_revision OR NEW.request_json IS DISTINCT FROM OLD.request_json
 OR (OLD.acknowledged_at IS NOT NULL AND NEW IS DISTINCT FROM OLD)
 THEN RAISE EXCEPTION 'room_assignment_delivery_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER room_assignment_delivery_immutable BEFORE UPDATE OR DELETE ON room_assignment_delivery FOR EACH ROW EXECUTE FUNCTION protect_room_assignment_delivery();
