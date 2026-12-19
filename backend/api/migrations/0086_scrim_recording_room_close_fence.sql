-- Durable remote receipt for coordinator close with exact preclosure lineage.
CREATE TABLE scrim_recording_room_close_fences(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,plan_id TEXT,room_revision INTEGER NOT NULL CHECK(room_revision>=0),
 room_request_id TEXT,closed_at INTEGER NOT NULL CHECK(closed_at>0),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_intake_sessions(league_id,scrim_id),
 CHECK((room_revision=0 AND plan_id IS NULL AND room_request_id IS NULL) OR
       (room_revision>0 AND plan_id IS NOT NULL AND room_request_id IS NOT NULL))
);
CREATE TRIGGER scrim_room_close_fence_guard BEFORE INSERT ON scrim_recording_room_close_fences BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM scrim_intake_sessions s WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.status='collecting')
 OR (NEW.room_revision=0 AND EXISTS(SELECT 1 FROM current_session_room_assignments r WHERE r.league_id=NEW.league_id AND r.session_kind='scrim' AND r.session_id=NEW.scrim_id))
 OR (NEW.room_revision>0 AND NOT EXISTS(
 SELECT 1 FROM session_room_assignment_revisions p JOIN current_session_room_assignments r
 ON r.league_id=p.league_id AND r.session_kind=p.session_kind AND r.session_id=p.session_id AND r.plan_id=p.plan_id AND r.scope_token=p.scope_token
 WHERE p.league_id=NEW.league_id AND p.session_kind='scrim' AND p.session_id=NEW.scrim_id
 AND p.plan_id=NEW.plan_id AND p.revision=NEW.room_revision AND p.request_id=NEW.room_request_id AND p.state IN('reported_ready','uncertain') AND p.source='coordinator_reported'
 AND (r.revision=p.revision OR (r.revision=p.revision+1 AND r.state='closed'))
 ))
 THEN RAISE(ABORT,'scrim_room_close_context_changed') END;
END;
CREATE TRIGGER scrim_room_close_fence_apply AFTER INSERT ON scrim_recording_room_close_fences BEGIN
 UPDATE scrim_intake_sessions SET status='closed',closed_at=NEW.closed_at WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id AND status='collecting';
END;
CREATE TRIGGER scrim_room_close_fence_no_update BEFORE UPDATE ON scrim_recording_room_close_fences BEGIN SELECT RAISE(ABORT,'scrim_room_close_fence_immutable'); END;
CREATE TRIGGER scrim_room_close_fence_no_delete BEFORE DELETE ON scrim_recording_room_close_fences BEGIN SELECT RAISE(ABORT,'scrim_room_close_fence_immutable'); END;
