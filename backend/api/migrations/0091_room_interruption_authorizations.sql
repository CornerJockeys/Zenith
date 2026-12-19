-- Short-lived, scope-pinned staff authorization for a local interrupted-worker
-- review. This is not a provider credential or permission to perform a write.
CREATE TABLE room_interruption_authorizations(
 league_id TEXT NOT NULL,request_id TEXT NOT NULL,scrim_id TEXT NOT NULL,plan_id TEXT NOT NULL,scope_token TEXT NOT NULL,
 expected_journal_id TEXT NOT NULL,expected_generation INTEGER NOT NULL,actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL,
 recorded_at INTEGER NOT NULL,expires_at INTEGER NOT NULL CHECK(expires_at>recorded_at AND expires_at<=recorded_at+600),
 PRIMARY KEY(league_id,request_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_frozen_plans(league_id,scrim_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER room_interruption_authorization_guard BEFORE INSERT ON room_interruption_authorizations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM league_admins WHERE league_id=NEW.league_id AND tmid_number=NEW.actor_tmid_number AND status='active')
 OR NEW.expected_generation<>COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=NEW.league_id),0)
 OR NOT EXISTS(SELECT 1 FROM scrim_frozen_plans f JOIN scrim_intake_sessions s ON s.league_id=f.league_id AND s.scrim_id=f.scrim_id WHERE f.league_id=NEW.league_id AND f.scrim_id=NEW.scrim_id AND f.plan_sha256=NEW.scope_token AND s.status='collecting')
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind='scrim' AND r.session_id=NEW.scrim_id AND (r.plan_id<>NEW.plan_id OR r.scope_token<>NEW.scope_token OR r.state='closed'))
 THEN RAISE(ABORT,'room_interruption_authorization_conflict') END;
END;
CREATE TRIGGER room_interruption_authorization_no_update BEFORE UPDATE ON room_interruption_authorizations BEGIN SELECT RAISE(ABORT,'room_interruption_authorization_immutable'); END;
CREATE TRIGGER room_interruption_authorization_no_delete BEFORE DELETE ON room_interruption_authorizations BEGIN SELECT RAISE(ABORT,'room_interruption_authorization_immutable'); END;
