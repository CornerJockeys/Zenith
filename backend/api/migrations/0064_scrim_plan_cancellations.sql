-- A cancellation can arrive before an ambiguous registration request.
-- Tombstone the stable ID even when no session row exists yet.
CREATE TABLE scrim_plan_cancellations (
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,season_id TEXT NOT NULL,queue_key TEXT NOT NULL,
 policy TEXT NOT NULL CHECK(policy='development'),cancelled_at INTEGER NOT NULL,
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id)
);
CREATE TRIGGER scrim_plan_cancel_guard BEFORE INSERT ON scrim_plan_cancellations BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM scrim_intake_sessions i WHERE i.league_id=NEW.league_id AND i.scrim_id=NEW.scrim_id
 AND (i.season_id<>NEW.season_id OR i.queue_key<>NEW.queue_key OR i.policy<>NEW.policy OR i.status NOT IN('collecting','cancelled')
 OR NOT EXISTS(SELECT 1 FROM scrim_frozen_plans p WHERE p.league_id=i.league_id AND p.scrim_id=i.scrim_id)))
 THEN RAISE(ABORT,'scrim_plan_cancellation_conflict') END;
END;
CREATE TRIGGER scrim_plan_cancel_apply AFTER INSERT ON scrim_plan_cancellations BEGIN
 UPDATE scrim_intake_sessions SET status='cancelled',closed_at=COALESCE(closed_at,NEW.cancelled_at)
 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id AND status='collecting';
END;
CREATE TRIGGER scrim_plan_cancelled_registration BEFORE INSERT ON scrim_intake_sessions
 WHEN EXISTS(SELECT 1 FROM scrim_plan_cancellations c WHERE c.league_id=NEW.league_id AND c.scrim_id=NEW.scrim_id)
 BEGIN SELECT RAISE(ABORT,'scrim_plan_cancelled'); END;
CREATE TRIGGER scrim_plan_cancelled_session_guard BEFORE UPDATE ON scrim_intake_sessions
 WHEN NEW.status<>'cancelled' AND EXISTS(SELECT 1 FROM scrim_plan_cancellations c WHERE c.league_id=OLD.league_id AND c.scrim_id=OLD.scrim_id)
 BEGIN SELECT RAISE(ABORT,'scrim_plan_cancelled'); END;
CREATE TRIGGER scrim_plan_cancel_no_update BEFORE UPDATE ON scrim_plan_cancellations BEGIN SELECT RAISE(ABORT,'scrim_plan_cancellation_immutable'); END;
CREATE TRIGGER scrim_plan_cancel_no_delete BEFORE DELETE ON scrim_plan_cancellations BEGIN SELECT RAISE(ABORT,'scrim_plan_cancellation_immutable'); END;
