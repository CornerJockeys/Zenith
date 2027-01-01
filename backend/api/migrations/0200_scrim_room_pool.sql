-- Operator-managed existing rooms. No provider writes or automatic provisioning.
CREATE TABLE scrim_room_pool(
 league_id TEXT NOT NULL,server_login TEXT NOT NULL,room_name TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),updated_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,server_login),
 CHECK(length(server_login) BETWEEN 1 AND 120),CHECK(length(room_name) BETWEEN 1 AND 20)
);

-- Preserve the existing immutable manual association contract. Production
-- policies can use it only for a currently enabled, explicitly pooled room.
DROP TRIGGER scrim_manual_room_context_guard;
CREATE TRIGGER scrim_manual_room_context_guard BEFORE INSERT ON scrim_manual_room_contexts BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=p.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.status='collecting' AND p.plan_sha256=NEW.scope_token
 AND (s.policy='development' OR EXISTS(SELECT 1 FROM scrim_room_pool q WHERE q.league_id=NEW.league_id
 AND q.server_login=NEW.server_login AND q.room_name=NEW.room_name AND q.enabled=1)))
 OR EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=NEW.league_id AND r.scrim_id=NEW.scrim_id)
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind='scrim' AND r.session_id=NEW.scrim_id)
 OR EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
 WHERE m.league_id=NEW.league_id AND m.server_login=NEW.server_login AND s.status='collecting')
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.server_login=NEW.server_login AND r.state<>'closed')
 THEN RAISE(ABORT,'manual_room_context_conflict') END;
END;

-- A provider assignment must not take a room already reserved for a scrim.
CREATE TRIGGER scrim_pool_provider_collision BEFORE INSERT ON session_room_assignment_revisions
 WHEN NEW.state<>'closed' AND NEW.server_login IS NOT NULL
 BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s
 ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
 WHERE m.league_id=NEW.league_id AND m.server_login=NEW.server_login AND s.status='collecting')
 THEN RAISE(ABORT,'room_assignment_room_conflict') END;
 END;
