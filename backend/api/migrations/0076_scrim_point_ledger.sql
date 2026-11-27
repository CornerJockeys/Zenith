-- Independent scrim-credit ledger. Neither a review nor an Elo update is credit.
CREATE TABLE scrim_point_applications(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,season_id TEXT NOT NULL,
 queue_key TEXT NOT NULL,policy TEXT NOT NULL CHECK(policy IN('competitive','casual')),
 result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 evidence_revision INTEGER NOT NULL CHECK(evidence_revision>=0),
 validity_revision INTEGER NOT NULL CHECK(validity_revision>0),
 started_at INTEGER NOT NULL CHECK(started_at>0),
 closed_at INTEGER NOT NULL CHECK(closed_at>=started_at),
 applied_at INTEGER NOT NULL CHECK(applied_at>=closed_at),
 points INTEGER NOT NULL CHECK(points BETWEEN 1 AND 1000000),
 participant_count INTEGER NOT NULL CHECK(participant_count BETWEEN 2 AND 64),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_accepted_results(league_id,scrim_id),
 FOREIGN KEY(league_id,season_id,queue_key,policy,validity_revision) REFERENCES scrim_validity_policies(league_id,season_id,queue_key,policy,revision)
);
CREATE TABLE scrim_point_ledger(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,
 PRIMARY KEY(league_id,scrim_id,tmid_number),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_point_applications(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id,tmid_number) REFERENCES scrim_intake_participants(league_id,scrim_id,tmid_number)
);
CREATE INDEX scrim_point_ledger_player ON scrim_point_ledger(league_id,tmid_number,scrim_id);
CREATE INDEX scrim_point_applications_season ON scrim_point_applications(league_id,season_id,closed_at,scrim_id);
CREATE TRIGGER scrim_point_application_gate BEFORE INSERT ON scrim_point_applications BEGIN
 SELECT RAISE(ABORT,'scrim_point_application_uncommissioned');
END;
CREATE TRIGGER scrim_point_application_guard BEFORE INSERT ON scrim_point_applications BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_accepted_results r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id
 JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=b.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.season_id=NEW.season_id
 AND s.queue_key=NEW.queue_key AND s.policy=NEW.policy AND s.status='closed'
 AND b.season_id=NEW.season_id AND b.queue_key=NEW.queue_key AND b.policy=NEW.policy
 AND s.evidence_revision=NEW.evidence_revision AND b.revision=NEW.validity_revision AND b.plan_sha256=NEW.plan_sha256
 AND s.closed_at=NEW.closed_at AND a.started_at=NEW.started_at AND r.result_sha256=NEW.result_sha256
 AND r.verified_at>=s.closed_at AND NEW.applied_at>=r.verified_at
 AND v.enabled=1 AND v.scoring_json IS NOT NULL AND v.eligibility_points=NEW.points
 AND NEW.participant_count=v.team_size*2
 AND NEW.participant_count=(SELECT count(*) FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id)
 ) THEN RAISE(ABORT,'scrim_point_context_changed') END;
END;
CREATE TRIGGER scrim_point_ledger_guard BEFORE INSERT ON scrim_point_ledger BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_point_applications a JOIN scrim_intake_participants t ON t.league_id=a.league_id AND t.scrim_id=a.scrim_id
 WHERE a.league_id=NEW.league_id AND a.scrim_id=NEW.scrim_id AND t.tmid_number=NEW.tmid_number
 AND (SELECT count(*) FROM scrim_point_ledger l WHERE l.league_id=a.league_id AND l.scrim_id=a.scrim_id)<a.participant_count
 ) THEN RAISE(ABORT,'scrim_point_context_changed') END;
END;
CREATE TRIGGER scrim_point_application_apply AFTER INSERT ON scrim_point_applications BEGIN
 INSERT INTO scrim_point_ledger(league_id,scrim_id,tmid_number)
 SELECT NEW.league_id,NEW.scrim_id,t.tmid_number FROM scrim_intake_participants t WHERE t.league_id=NEW.league_id AND t.scrim_id=NEW.scrim_id;
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
END;
CREATE TRIGGER scrim_point_application_no_update BEFORE UPDATE ON scrim_point_applications BEGIN SELECT RAISE(ABORT,'scrim_point_application_immutable'); END;
CREATE TRIGGER scrim_point_application_no_delete BEFORE DELETE ON scrim_point_applications BEGIN SELECT RAISE(ABORT,'scrim_point_application_immutable'); END;
CREATE TRIGGER scrim_point_ledger_no_update BEFORE UPDATE ON scrim_point_ledger BEGIN SELECT RAISE(ABORT,'scrim_point_ledger_immutable'); END;
CREATE TRIGGER scrim_point_ledger_no_delete BEFORE DELETE ON scrim_point_ledger BEGIN SELECT RAISE(ABORT,'scrim_point_ledger_immutable'); END;
