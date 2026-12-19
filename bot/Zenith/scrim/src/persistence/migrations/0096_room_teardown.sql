-- Teardown has its own irreversible claim. A lost response must not cause
-- another deactivate write or a transition back to provisioning.
CREATE TABLE room_teardown_attempts(
 plan_id TEXT PRIMARY KEY,league_id TEXT NOT NULL,session_id TEXT NOT NULL,
 request_id TEXT NOT NULL,operator_id TEXT NOT NULL,reason TEXT NOT NULL,
 provider_api_room_id TEXT NOT NULL,provider_internal_room_id TEXT NOT NULL,club_id INTEGER NOT NULL CHECK(club_id>0),
 expected_journal_id BIGINT NOT NULL REFERENCES room_execution_journal(journal_id),
 claimed_at TIMESTAMPTZ NOT NULL,UNIQUE(league_id,request_id)
);
CREATE TABLE room_teardown_observations(
 observation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 plan_id TEXT NOT NULL REFERENCES room_teardown_attempts(plan_id),
 state TEXT NOT NULL CHECK(state IN('uncertain','confirmed_inactive')),
 operator_id TEXT NOT NULL,reason TEXT NOT NULL,observed_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX room_teardown_confirmed_once ON room_teardown_observations(plan_id) WHERE state='confirmed_inactive';
CREATE TRIGGER room_teardown_attempts_immutable BEFORE UPDATE OR DELETE ON room_teardown_attempts FOR EACH ROW EXECUTE FUNCTION protect_room_execution_journal();
CREATE TRIGGER room_teardown_observations_immutable BEFORE UPDATE OR DELETE ON room_teardown_observations FOR EACH ROW EXECUTE FUNCTION protect_room_execution_journal();
