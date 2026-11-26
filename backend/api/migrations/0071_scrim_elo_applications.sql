-- One atomic application per authoritative scrim. The commissioning lock
-- stays in place until an approved source and placement contract exist.
CREATE TABLE scrim_elo_applications(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,season_id TEXT NOT NULL,
 result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 evidence_revision INTEGER NOT NULL CHECK(evidence_revision>=0),
 validity_revision INTEGER NOT NULL CHECK(validity_revision>0),
 policy_revision INTEGER NOT NULL CHECK(policy_revision>0),
 started_at INTEGER NOT NULL CHECK(started_at>0),
 closed_at INTEGER NOT NULL CHECK(closed_at>=started_at),
 applied_at INTEGER NOT NULL CHECK(applied_at>=closed_at),
 round_count INTEGER NOT NULL CHECK(round_count BETWEEN 1 AND 512),
 updates_json TEXT NOT NULL CHECK(json_valid(updates_json) AND json_type(updates_json)='array' AND json_array_length(updates_json) BETWEEN 2 AND 64),
 PRIMARY KEY(league_id,scrim_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_accepted_results(league_id,scrim_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES scrim_elo_policies(league_id,season_id,revision)
);
CREATE INDEX scrim_elo_application_season ON scrim_elo_applications(league_id,season_id,started_at);
CREATE TRIGGER scrim_elo_application_gate BEFORE INSERT ON scrim_elo_applications BEGIN
 SELECT RAISE(ABORT,'scrim_elo_application_uncommissioned');
END;
CREATE TRIGGER scrim_elo_application_guard BEFORE INSERT ON scrim_elo_applications BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_accepted_results r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id
 JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=b.plan_sha256
 JOIN scrim_elo_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.revision=NEW.policy_revision
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.season_id=NEW.season_id AND s.policy='competitive' AND s.status='closed'
 AND s.evidence_revision=NEW.evidence_revision AND b.revision=NEW.validity_revision AND b.plan_sha256=NEW.plan_sha256
 AND s.closed_at=NEW.closed_at AND a.started_at=NEW.started_at AND r.result_sha256=NEW.result_sha256 AND r.rating_applied_at IS NULL
 AND r.verified_at>=s.closed_at AND NEW.applied_at>=r.verified_at
 AND v.enabled=1 AND v.rating_allowed=1 AND v.scoring_json IS NOT NULL
 AND p.effective_at<=s.created_at AND p.revision=(SELECT MAX(x.revision) FROM scrim_elo_policies x WHERE x.league_id=s.league_id AND x.season_id=s.season_id AND x.effective_at<=s.created_at)
 AND NEW.round_count>=v.map_count*v.min_scoring_rounds
 AND json_array_length(NEW.updates_json)=v.team_size*2
 AND json_array_length(NEW.updates_json)=(SELECT count(*) FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id)
 ) THEN RAISE(ABORT,'elo_application_context_changed') END;
 SELECT CASE WHEN (SELECT count(DISTINCT json_extract(j.value,'$.tmidNumber')) FROM json_each(NEW.updates_json) j)<>json_array_length(NEW.updates_json)
 OR EXISTS(SELECT 1 FROM json_each(NEW.updates_json) j WHERE
 json_type(j.value,'$.tmidNumber') IS NOT 'integer' OR json_type(j.value,'$.priorSequence') IS NOT 'integer'
 OR json_type(j.value,'$.priorRating') IS NOT 'integer' OR json_type(j.value,'$.priorRoundsPlayed') IS NOT 'integer'
 OR json_type(j.value,'$.rating') IS NOT 'integer' OR json_type(j.value,'$.roundsPlayed') IS NOT 'integer'
 OR json_type(j.value,'$.provisional') NOT IN('true','false') OR json_type(j.value,'$.provisional') IS NULL
 OR json_extract(j.value,'$.roundsPlayed')<>json_extract(j.value,'$.priorRoundsPlayed')+NEW.round_count
 OR NOT EXISTS(SELECT 1 FROM scrim_intake_participants t WHERE t.league_id=NEW.league_id AND t.scrim_id=NEW.scrim_id AND t.tmid_number=json_extract(j.value,'$.tmidNumber'))
 OR NOT EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id AND l.tmid_number=json_extract(j.value,'$.tmidNumber')
 AND l.sequence=json_extract(j.value,'$.priorSequence') AND l.rating=json_extract(j.value,'$.priorRating') AND l.rounds_played=json_extract(j.value,'$.priorRoundsPlayed')
 AND l.effective_at<NEW.started_at AND l.sequence=(SELECT MAX(z.sequence) FROM scrim_elo_ledger z WHERE z.league_id=l.league_id AND z.season_id=l.season_id AND z.tmid_number=l.tmid_number))
 OR json_extract(j.value,'$.provisional')<>(json_extract(j.value,'$.roundsPlayed')<(SELECT json_extract(p.policy_json,'$.provisionalRounds') FROM scrim_elo_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision))
 ) THEN RAISE(ABORT,'elo_application_prior_state_changed') END;
 -- A prior stale application may affect other players through opponents;
 -- block the whole season until correction/replay, not just its participants.
 SELECT CASE WHEN EXISTS(SELECT 1 FROM scrim_elo_applications x JOIN scrim_intake_sessions s ON s.league_id=x.league_id AND s.scrim_id=x.scrim_id
 JOIN scrim_accepted_results r ON r.league_id=x.league_id AND r.scrim_id=x.scrim_id
 WHERE x.league_id=NEW.league_id AND x.season_id=NEW.season_id AND (s.evidence_revision<>x.evidence_revision OR s.status<>'closed' OR r.result_sha256<>x.result_sha256))
 THEN RAISE(ABORT,'elo_application_history_stale') END;
 -- Conservatively block unresolved earlier reservations involving any racer,
 -- including equal-second/overlapping sessions. No arbitrary tie-break.
 SELECT CASE WHEN EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 LEFT JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.scrim_id<>NEW.scrim_id AND s.policy='competitive' AND s.status<>'cancelled' AND v.rating_allowed=1 AND v.enabled=1
 AND COALESCE(a.started_at,s.created_at)<=NEW.closed_at
 AND NOT EXISTS(SELECT 1 FROM scrim_elo_applications x WHERE x.league_id=s.league_id AND x.scrim_id=s.scrim_id)
 AND EXISTS(SELECT 1 FROM scrim_intake_participants t JOIN scrim_intake_participants u ON u.league_id=t.league_id AND u.tmid_number=t.tmid_number WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id AND u.scrim_id=NEW.scrim_id)
 ) THEN RAISE(ABORT,'elo_application_earlier_or_overlapping_scrim') END;
END;
DROP TRIGGER scrim_elo_application_uncommissioned;
-- Direct ledger appends cannot precede their single application record.
CREATE TRIGGER scrim_elo_application_uncommissioned BEFORE INSERT ON scrim_elo_ledger WHEN NEW.entry_kind='scrim' BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_elo_applications a,json_each(a.updates_json) j
 WHERE a.league_id=NEW.league_id AND a.season_id=NEW.season_id AND a.scrim_id=NEW.source_scrim_id AND a.result_sha256=NEW.source_result_sha256
 AND a.policy_revision=NEW.policy_revision AND a.closed_at=NEW.effective_at AND a.applied_at=NEW.recorded_at
 AND NEW.tmid_number=json_extract(j.value,'$.tmidNumber') AND NEW.sequence=json_extract(j.value,'$.priorSequence')+1
 AND NEW.prior_rating=json_extract(j.value,'$.priorRating') AND NEW.prior_rounds=json_extract(j.value,'$.priorRoundsPlayed')
 AND NEW.rating=json_extract(j.value,'$.rating') AND NEW.rounds_played=json_extract(j.value,'$.roundsPlayed') AND NEW.provisional=json_extract(j.value,'$.provisional')
 ) THEN RAISE(ABORT,'scrim_elo_application_uncommissioned') END;
END;
CREATE TRIGGER scrim_elo_application_apply AFTER INSERT ON scrim_elo_applications BEGIN
 INSERT INTO scrim_elo_ledger(league_id,season_id,tmid_number,sequence,policy_revision,entry_kind,effective_at,recorded_at,prior_rating,prior_rounds,rating,rounds_played,provisional,source_scrim_id,source_result_sha256,reason)
 SELECT NEW.league_id,NEW.season_id,json_extract(j.value,'$.tmidNumber'),json_extract(j.value,'$.priorSequence')+1,NEW.policy_revision,'scrim',NEW.closed_at,NEW.applied_at,
 json_extract(j.value,'$.priorRating'),json_extract(j.value,'$.priorRoundsPlayed'),json_extract(j.value,'$.rating'),json_extract(j.value,'$.roundsPlayed'),json_extract(j.value,'$.provisional'),NEW.scrim_id,NEW.result_sha256,'Authoritative scrim rating application'
 FROM json_each(NEW.updates_json) j;
 UPDATE scrim_accepted_results SET rating_applied_at=NEW.applied_at WHERE league_id=NEW.league_id AND scrim_id=NEW.scrim_id;
END;
CREATE TRIGGER scrim_elo_application_no_update BEFORE UPDATE ON scrim_elo_applications BEGIN SELECT RAISE(ABORT,'elo_application_immutable'); END;
CREATE TRIGGER scrim_elo_application_no_delete BEFORE DELETE ON scrim_elo_applications BEGIN SELECT RAISE(ABORT,'elo_application_immutable'); END;
CREATE TRIGGER scrim_rating_applied_guard BEFORE UPDATE ON scrim_accepted_results
 WHEN NEW.rating_applied_at IS NOT OLD.rating_applied_at OR EXISTS(SELECT 1 FROM scrim_elo_applications a WHERE a.league_id=OLD.league_id AND a.scrim_id=OLD.scrim_id)
 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM scrim_elo_applications a WHERE a.league_id=OLD.league_id AND a.scrim_id=OLD.scrim_id AND a.applied_at=NEW.rating_applied_at AND a.result_sha256=NEW.result_sha256)
 OR NEW.league_id IS NOT OLD.league_id OR NEW.scrim_id IS NOT OLD.scrim_id OR NEW.result_object_key IS NOT OLD.result_object_key OR NEW.result_sha256 IS NOT OLD.result_sha256 OR NEW.verified_at IS NOT OLD.verified_at
 THEN RAISE(ABORT,'elo_application_immutable') END;
END;
