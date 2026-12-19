-- Freeze the pre-close room lineage before sending a recording close.
-- Room mutations and fence creation serialize on the local session row.
CREATE TABLE scrim_recording_room_close_fences(
 scrim_id TEXT PRIMARY KEY REFERENCES scrim_sessions(id),
 league_id TEXT NOT NULL,room_plan_id TEXT,room_report_revision INTEGER NOT NULL CHECK(room_report_revision>=0),
 room_request_id TEXT,created_at TIMESTAMPTZ NOT NULL,
 CHECK((room_report_revision=0 AND room_plan_id IS NULL AND room_request_id IS NULL) OR
       (room_report_revision>0 AND room_plan_id IS NOT NULL AND room_request_id IS NOT NULL))
);
CREATE TRIGGER scrim_recording_room_close_fence_immutable BEFORE UPDATE OR DELETE ON scrim_recording_room_close_fences FOR EACH ROW EXECUTE FUNCTION protect_room_execution_journal();
CREATE FUNCTION guard_scrim_room_close_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE session_state TEXT;
BEGIN
 IF NEW.purpose<>'scrim' THEN RETURN NEW; END IF;
 SELECT status INTO session_state FROM scrim_sessions WHERE id=NEW.aggregate_id AND league_id=NEW.league_id FOR UPDATE;
 IF TG_OP='INSERT' AND session_state IN('submitted','verified','cancelled') THEN RAISE EXCEPTION 'scrim_room_session_ended'; END IF;
 IF EXISTS(SELECT 1 FROM scrim_recording_room_close_fences f WHERE f.scrim_id=NEW.aggregate_id AND f.league_id=NEW.league_id) THEN
  IF TG_OP='INSERT' THEN RAISE EXCEPTION 'scrim_room_close_fenced'; END IF;
  IF (NEW.status IS DISTINCT FROM OLD.status AND NEW.status<>'deactivated')
  OR NEW.provider IS DISTINCT FROM OLD.provider OR NEW.provider_api_room_id IS DISTINCT FROM OLD.provider_api_room_id
  OR NEW.provider_internal_room_id IS DISTINCT FROM OLD.provider_internal_room_id
  OR (NEW.join_link IS NOT NULL AND NEW.join_link IS DISTINCT FROM OLD.join_link)
  THEN RAISE EXCEPTION 'scrim_room_close_fenced'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER scrim_room_close_fence_guard BEFORE INSERT OR UPDATE ON room_provisioning_plans FOR EACH ROW EXECUTE FUNCTION guard_scrim_room_close_fence();
CREATE FUNCTION freeze_scrim_recording_room_close(target_league TEXT,target_scrim TEXT) RETURNS SETOF scrim_recording_room_close_fences LANGUAGE plpgsql AS $$
DECLARE s TEXT; n INTEGER; plan_key TEXT; rev INTEGER; req TEXT;
BEGIN
 SELECT status INTO s FROM scrim_sessions WHERE id=target_scrim AND league_id=target_league FOR UPDATE;
 IF s IS NULL OR s NOT IN('submitted','verified') THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM scrim_recording_room_close_fences f WHERE f.scrim_id=target_scrim AND f.league_id=target_league) THEN
  RETURN QUERY SELECT * FROM scrim_recording_room_close_fences f WHERE f.scrim_id=target_scrim AND f.league_id=target_league; RETURN;
 END IF;
 SELECT count(*)::int,min(plan_id) INTO n,plan_key FROM room_provisioning_plans WHERE league_id=target_league AND aggregate_id=target_scrim AND purpose='scrim';
 IF n>1 THEN RETURN; END IF;
 IF n=0 THEN rev:=0;req:=NULL;
 ELSE
  -- Never freeze an in-flight create, incomplete historical lineage or undelivered report.
  IF EXISTS(SELECT 1 FROM room_provisioning_plans WHERE plan_id=plan_key AND status NOT IN('ready','active','completed','deactivated','uncertain','failed')) THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM scrim_room_assignment_delivery_candidates c LEFT JOIN room_assignment_delivery d ON d.journal_id=c.journal_id AND d.acknowledged_at IS NOT NULL
    WHERE c.plan_id=plan_key AND c.report_state<>'closed' AND d.journal_id IS NULL) THEN RETURN; END IF;
  SELECT d.report_revision,d.request_id INTO rev,req FROM scrim_room_assignment_delivery_candidates c JOIN room_assignment_delivery d ON d.journal_id=c.journal_id AND d.acknowledged_at IS NOT NULL
    WHERE c.plan_id=plan_key AND c.report_state<>'closed' ORDER BY d.report_revision DESC LIMIT 1;
  IF rev IS NULL OR req IS NULL OR rev<2 THEN RETURN; END IF;
 END IF;
 INSERT INTO scrim_recording_room_close_fences(scrim_id,league_id,room_plan_id,room_report_revision,room_request_id,created_at) VALUES(target_scrim,target_league,plan_key,rev,req,now());
 RETURN QUERY SELECT * FROM scrim_recording_room_close_fences f WHERE f.scrim_id=target_scrim AND f.league_id=target_league;
END $$;
