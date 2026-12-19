-- Prospective queue/season/class policies; no historical backfill.
CREATE TABLE scrim_validity_policies(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,queue_key TEXT NOT NULL,
 policy TEXT NOT NULL CHECK(policy IN('competitive','casual','development')),
 revision INTEGER NOT NULL CHECK(revision>0),effective_at INTEGER NOT NULL CHECK(effective_at>0),
 enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),
 team_size INTEGER NOT NULL CHECK(team_size BETWEEN 1 AND 32),
 map_count INTEGER NOT NULL CHECK(map_count BETWEEN 1 AND 32),
 min_scoring_rounds INTEGER NOT NULL CHECK(min_scoring_rounds BETWEEN 1 AND 1000),
 rating_allowed INTEGER NOT NULL CHECK(rating_allowed IN(0,1)),
 eligibility_points INTEGER NOT NULL CHECK(eligibility_points BETWEEN 0 AND 1000000),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0 AND effective_at>=recorded_at),
 CHECK(policy='competitive' OR rating_allowed=0),
 CHECK(policy<>'development' OR eligibility_points=0),
 CHECK(enabled=1 OR (rating_allowed=0 AND eligibility_points=0)),
 PRIMARY KEY(league_id,season_id,queue_key,policy,revision),
 UNIQUE(league_id,season_id,queue_key,policy,effective_at),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER scrim_validity_policy_guard BEFORE INSERT ON scrim_validity_policies BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('planned','registration','active') AND (s.ends_at IS NULL OR NEW.effective_at<s.ends_at))
 OR NOT EXISTS(SELECT 1 FROM league_admins a WHERE a.league_id=NEW.league_id AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR NEW.revision<>1+COALESCE((SELECT MAX(p.revision) FROM scrim_validity_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.queue_key=NEW.queue_key AND p.policy=NEW.policy),0)
 OR EXISTS(SELECT 1 FROM scrim_validity_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.queue_key=NEW.queue_key AND p.policy=NEW.policy AND p.effective_at>=NEW.effective_at)
 OR EXISTS(SELECT 1 FROM scrim_intake_sessions s WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.queue_key=NEW.queue_key AND s.policy=NEW.policy AND s.created_at>=NEW.effective_at)
 THEN RAISE(ABORT,'scrim_validity_revision_conflict') END;
END;
CREATE TRIGGER scrim_validity_policy_no_update BEFORE UPDATE ON scrim_validity_policies BEGIN SELECT RAISE(ABORT,'scrim_validity_policy_immutable'); END;
CREATE TRIGGER scrim_validity_policy_no_delete BEFORE DELETE ON scrim_validity_policies BEGIN SELECT RAISE(ABORT,'scrim_validity_policy_immutable'); END;
CREATE TABLE scrim_validity_bindings(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,season_id TEXT NOT NULL,queue_key TEXT NOT NULL,
 policy TEXT NOT NULL,revision INTEGER NOT NULL,plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_frozen_plans(league_id,scrim_id),
 FOREIGN KEY(league_id,season_id,queue_key,policy,revision) REFERENCES scrim_validity_policies(league_id,season_id,queue_key,policy,revision)
);
CREATE TRIGGER scrim_validity_binding_guard BEFORE INSERT ON scrim_validity_bindings BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_frozen_plans f JOIN scrim_intake_sessions s ON s.league_id=f.league_id AND s.scrim_id=f.scrim_id
 JOIN scrim_validity_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.queue_key=s.queue_key AND p.policy=s.policy
 WHERE f.league_id=NEW.league_id AND f.scrim_id=NEW.scrim_id AND f.plan_sha256=NEW.plan_sha256
 AND s.status='collecting' AND s.season_id=NEW.season_id AND s.queue_key=NEW.queue_key AND s.policy=NEW.policy
 AND p.revision=NEW.revision AND p.enabled=1 AND p.effective_at<=f.frozen_at
 AND p.revision=(SELECT MAX(x.revision) FROM scrim_validity_policies x WHERE x.league_id=p.league_id AND x.season_id=p.season_id AND x.queue_key=p.queue_key AND x.policy=p.policy AND x.effective_at<=f.frozen_at)
 AND p.team_size*2=json_array_length(f.plan_json,'$.participants') AND p.map_count=json_array_length(f.plan_json,'$.maps')
 AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=f.league_id AND r.scrim_id=f.scrim_id)
 AND NOT EXISTS(SELECT 1 FROM scrim_plan_activations a WHERE a.league_id=f.league_id AND a.scrim_id=f.scrim_id)
 ) THEN RAISE(ABORT,'scrim_validity_binding_conflict') END;
END;
CREATE TRIGGER scrim_validity_binding_no_update BEFORE UPDATE ON scrim_validity_bindings BEGIN SELECT RAISE(ABORT,'scrim_validity_binding_immutable'); END;
CREATE TRIGGER scrim_validity_binding_no_delete BEFORE DELETE ON scrim_validity_bindings BEGIN SELECT RAISE(ABORT,'scrim_validity_binding_immutable'); END;
CREATE TRIGGER scrim_validity_bind_on_freeze AFTER INSERT ON scrim_frozen_plans BEGIN
 SELECT CASE WHEN json_extract(NEW.plan_json,'$.policy')<>'development' AND NOT EXISTS(
 SELECT 1 FROM scrim_validity_policies p WHERE p.league_id=NEW.league_id
 AND p.season_id=json_extract(NEW.plan_json,'$.seasonId') AND p.queue_key=json_extract(NEW.plan_json,'$.queueKey')
 AND p.policy=json_extract(NEW.plan_json,'$.policy') AND p.effective_at<=NEW.frozen_at)
 THEN RAISE(ABORT,'scrim_validity_policy_required') END;
 INSERT INTO scrim_validity_bindings(league_id,scrim_id,season_id,queue_key,policy,revision,plan_sha256)
 SELECT NEW.league_id,NEW.scrim_id,p.season_id,p.queue_key,p.policy,p.revision,NEW.plan_sha256 FROM scrim_validity_policies p
 WHERE p.league_id=NEW.league_id AND p.season_id=json_extract(NEW.plan_json,'$.seasonId')
 AND p.queue_key=json_extract(NEW.plan_json,'$.queueKey') AND p.policy=json_extract(NEW.plan_json,'$.policy') AND p.effective_at<=NEW.frozen_at
 ORDER BY p.revision DESC LIMIT 1;
END;
CREATE TRIGGER scrim_validity_binding_revision AFTER INSERT ON scrim_validity_bindings BEGIN
 UPDATE scrim_intake_sessions SET evidence_revision=evidence_revision+1 WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
