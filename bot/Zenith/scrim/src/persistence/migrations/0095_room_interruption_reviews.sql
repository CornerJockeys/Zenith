-- Explicit operator reconciliation, never an age-based retry or a new create.
CREATE TABLE room_interruption_reviews(
 plan_id TEXT NOT NULL,league_id TEXT NOT NULL,request_id TEXT NOT NULL,
 expected_journal_id BIGINT NOT NULL REFERENCES room_execution_journal(journal_id),
 operator_id TEXT NOT NULL CHECK(length(trim(operator_id)) BETWEEN 1 AND 120),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 provider_api_room_id TEXT,provider_internal_room_id TEXT,
 reviewed_at TIMESTAMPTZ NOT NULL,
 PRIMARY KEY(league_id,request_id),UNIQUE(expected_journal_id)
);
CREATE TRIGGER room_interruption_reviews_immutable BEFORE UPDATE OR DELETE ON room_interruption_reviews
 FOR EACH ROW EXECUTE FUNCTION protect_room_execution_journal();
CREATE FUNCTION guard_room_interruption_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM room_provisioning_plans p JOIN room_execution_journal j ON j.plan_id=p.plan_id
  WHERE p.plan_id=NEW.plan_id AND p.league_id=NEW.league_id AND p.status='provisioning'
  AND j.journal_id=NEW.expected_journal_id AND j.league_id=p.league_id AND j.state='provisioning'
  AND j.origin='transition' AND NOT EXISTS(SELECT 1 FROM room_execution_journal n WHERE n.plan_id=p.plan_id AND n.journal_id>j.journal_id)
  AND p.provider_api_room_id IS NOT DISTINCT FROM NEW.provider_api_room_id AND p.provider_internal_room_id IS NOT DISTINCT FROM NEW.provider_internal_room_id)
 THEN RAISE EXCEPTION 'room_interruption_context_changed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER room_interruption_review_guard BEFORE INSERT ON room_interruption_reviews FOR EACH ROW EXECUTE FUNCTION guard_room_interruption_review();
