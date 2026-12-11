-- A manually arranged room is expected evidence context, not a provider-owned room.
CREATE TABLE scrim_manual_room_contexts(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,scope_token TEXT NOT NULL,
 room_name TEXT NOT NULL CHECK(length(room_name) BETWEEN 1 AND 120),
 server_login TEXT NOT NULL CHECK(length(server_login) BETWEEN 1 AND 120),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id)
);
CREATE TRIGGER scrim_manual_room_context_guard BEFORE INSERT ON scrim_manual_room_contexts BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans p ON p.league_id=s.league_id AND p.scrim_id=s.scrim_id
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=p.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.policy='development' AND s.status='collecting' AND p.plan_sha256=NEW.scope_token)
 OR EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=NEW.league_id AND r.scrim_id=NEW.scrim_id)
 OR EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind='scrim' AND r.session_id=NEW.scrim_id)
 OR EXISTS(SELECT 1 FROM scrim_manual_room_contexts m JOIN scrim_intake_sessions s ON s.league_id=m.league_id AND s.scrim_id=m.scrim_id
 WHERE m.league_id=NEW.league_id AND m.server_login=NEW.server_login COLLATE BINARY AND s.status='collecting')
 THEN RAISE(ABORT,'manual_room_context_conflict') END;
END;
CREATE TRIGGER scrim_manual_room_no_provider_assignment BEFORE INSERT ON session_room_assignment_revisions
 WHEN NEW.session_kind='scrim' AND EXISTS(SELECT 1 FROM scrim_manual_room_contexts m WHERE m.league_id=NEW.league_id AND m.scrim_id=NEW.session_id)
 BEGIN SELECT RAISE(ABORT,'room_assignment_context_changed'); END;
CREATE TRIGGER scrim_manual_room_context_generation AFTER INSERT ON scrim_manual_room_contexts BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
CREATE TRIGGER scrim_manual_room_context_no_update BEFORE UPDATE ON scrim_manual_room_contexts BEGIN SELECT RAISE(ABORT,'manual_room_context_immutable'); END;
CREATE TRIGGER scrim_manual_room_context_no_delete BEFORE DELETE ON scrim_manual_room_contexts BEGIN SELECT RAISE(ABORT,'manual_room_context_immutable'); END;
