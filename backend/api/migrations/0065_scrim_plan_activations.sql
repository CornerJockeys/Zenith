-- Coordinator activation is not a native room/race-start attestation.
CREATE TABLE scrim_plan_activations (
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 started_at INTEGER NOT NULL CHECK(started_at>0),confirmed_at INTEGER NOT NULL CHECK(confirmed_at>=started_at),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_frozen_plans(league_id,scrim_id)
);
CREATE TRIGGER scrim_plan_activation_guard BEFORE INSERT ON scrim_plan_activations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM scrim_frozen_plans p JOIN scrim_intake_sessions i ON i.league_id=p.league_id AND i.scrim_id=p.scrim_id
 WHERE p.league_id=NEW.league_id AND p.scrim_id=NEW.scrim_id AND p.plan_sha256=NEW.plan_sha256 AND i.status='collecting'
 AND NEW.started_at>=p.frozen_at AND NOT EXISTS(SELECT 1 FROM scrim_plan_cancellations c WHERE c.league_id=p.league_id AND c.scrim_id=p.scrim_id))
 THEN RAISE(ABORT,'scrim_activation_context_changed') END;
END;
CREATE TRIGGER scrim_plan_activation_no_update BEFORE UPDATE ON scrim_plan_activations BEGIN SELECT RAISE(ABORT,'scrim_activation_immutable'); END;
CREATE TRIGGER scrim_plan_activation_no_delete BEFORE DELETE ON scrim_plan_activations BEGIN SELECT RAISE(ABORT,'scrim_activation_immutable'); END;
CREATE TRIGGER scrim_plan_activation_cancel_guard BEFORE INSERT ON scrim_plan_cancellations
 WHEN EXISTS(SELECT 1 FROM scrim_plan_activations a WHERE a.league_id=NEW.league_id AND a.scrim_id=NEW.scrim_id)
 BEGIN SELECT RAISE(ABORT,'scrim_plan_cancellation_conflict'); END;
