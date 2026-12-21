-- Staged S1 FFA application ledger; no live commissioning.
CREATE TABLE season_ffa_rating_applications(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,season_id TEXT NOT NULL,policy_revision INTEGER NOT NULL CHECK(policy_revision=1),
 result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),
 evidence_revision INTEGER NOT NULL CHECK(evidence_revision>=0),validity_revision INTEGER NOT NULL CHECK(validity_revision>0),
 started_at INTEGER NOT NULL CHECK(started_at>0),closed_at INTEGER NOT NULL CHECK(closed_at>=started_at),applied_at INTEGER NOT NULL CHECK(applied_at>=closed_at),
 updates_json TEXT NOT NULL CHECK(json_valid(updates_json) AND json_type(updates_json)='array' AND json_array_length(updates_json)=4),
 PRIMARY KEY(league_id,scrim_id),
 UNIQUE(league_id,scrim_id,season_id),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_accepted_results(league_id,scrim_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_rating_opening_policies(league_id,season_id,revision)
);
CREATE INDEX season_ffa_rating_applications_season ON season_ffa_rating_applications(league_id,season_id,closed_at);
CREATE TABLE season_ffa_rating_entries(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,scrim_id TEXT NOT NULL,
 scrims_played INTEGER NOT NULL CHECK(scrims_played>0),prior_rating INTEGER NOT NULL CHECK(prior_rating BETWEEN 0 AND 2000),
 rating INTEGER NOT NULL CHECK(rating BETWEEN 0 AND 2000),position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 4),
 provisional INTEGER NOT NULL CHECK(provisional IN(0,1)),effective_at INTEGER NOT NULL CHECK(effective_at>0),
 PRIMARY KEY(league_id,season_id,tmid_number,scrims_played),
 UNIQUE(league_id,scrim_id,tmid_number),
 FOREIGN KEY(league_id,scrim_id,season_id) REFERENCES season_ffa_rating_applications(league_id,scrim_id,season_id),
 FOREIGN KEY(league_id,season_id,tmid_number) REFERENCES season_rating_seeds(league_id,season_id,tmid_number)
);
CREATE VIEW current_season_ffa_rating AS
 SELECT s.league_id,s.season_id,s.tmid_number,COALESCE(e.rating,s.rating) AS rating,
 COALESCE(e.scrims_played,s.scrims_played) AS scrims_played,s.matches_played,
 COALESCE(e.provisional,1) AS provisional,COALESCE(e.effective_at,s.recorded_at) AS effective_at
 FROM season_rating_seeds s LEFT JOIN season_ffa_rating_entries e
 ON e.league_id=s.league_id AND e.season_id=s.season_id AND e.tmid_number=s.tmid_number
 AND e.scrims_played=(SELECT MAX(x.scrims_played) FROM season_ffa_rating_entries x WHERE x.league_id=s.league_id AND x.season_id=s.season_id AND x.tmid_number=s.tmid_number);
-- Source corrections can change opponent expectations downstream: fence the entire season.
CREATE VIEW stale_season_ffa_rating AS
 SELECT DISTINCT a.league_id,a.season_id FROM season_ffa_rating_applications a
 LEFT JOIN scrim_intake_sessions s ON s.league_id=a.league_id AND s.scrim_id=a.scrim_id
 LEFT JOIN scrim_accepted_results r ON r.league_id=a.league_id AND r.scrim_id=a.scrim_id
 WHERE s.status IS NOT 'closed' OR s.evidence_revision IS NOT a.evidence_revision OR s.closed_at IS NOT a.closed_at
 OR r.result_sha256 IS NOT a.result_sha256 OR EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=a.league_id AND h.target_kind='scrim' AND h.target_id=a.scrim_id);
CREATE TRIGGER season_ffa_rating_uncommissioned BEFORE INSERT ON season_ffa_rating_applications BEGIN
 SELECT RAISE(ABORT,'season_ffa_rating_uncommissioned');
END;
CREATE TRIGGER season_ffa_rating_application_guard BEFORE INSERT ON season_ffa_rating_applications BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_accepted_results r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id
 JOIN scrim_frozen_plans f ON f.league_id=s.league_id AND f.scrim_id=s.scrim_id
 JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id AND b.plan_sha256=f.plan_sha256
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=f.plan_sha256
 JOIN season_rating_opening_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.revision=NEW.policy_revision
 JOIN seasons z ON z.league_id=s.league_id AND z.season_id=s.season_id
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.season_id=NEW.season_id AND s.status='closed' AND s.policy='competitive'
 AND b.season_id=s.season_id AND b.queue_key=s.queue_key AND b.policy=s.policy
 AND s.evidence_revision=NEW.evidence_revision AND s.closed_at=NEW.closed_at AND r.result_sha256=NEW.result_sha256
 AND r.rating_applied_at IS NULL AND r.verified_at>=s.closed_at AND r.verified_at<=NEW.applied_at
 AND f.plan_sha256=NEW.plan_sha256 AND json_extract(f.plan_json,'$.sidePolicyVersion')='ffa-slot-order-v1'
 AND a.started_at=NEW.started_at AND a.started_at>=s.created_at AND b.revision=NEW.validity_revision
 AND v.enabled=1 AND v.rating_allowed=1 AND v.team_size=1 AND json_extract(v.scoring_json,'$.method')='ffa_map_placement_v1'
 AND p.recorded_at<=s.created_at AND z.status='active' AND (z.ends_at IS NULL OR NEW.closed_at<z.ends_at)
 AND NOT EXISTS(SELECT 1 FROM scrim_elo_applications l WHERE l.league_id=s.league_id AND l.scrim_id=s.scrim_id)
 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id)
 AND (SELECT count(*) FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id)=4
 ) OR EXISTS(SELECT 1 FROM stale_season_ffa_rating h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id)
 THEN RAISE(ABORT,'season_ffa_context_changed') END;
 SELECT CASE WHEN (SELECT count(DISTINCT json_extract(j.value,'$.tmidNumber')) FROM json_each(NEW.updates_json) j)<>4
 OR (SELECT count(DISTINCT json_extract(j.value,'$.position')) FROM json_each(NEW.updates_json) j)<>4
 OR EXISTS(SELECT 1 FROM json_each(NEW.updates_json) j WHERE
 json_type(j.value,'$.tmidNumber') IS NOT 'integer' OR json_type(j.value,'$.position') IS NOT 'integer' OR json_extract(j.value,'$.position') NOT BETWEEN 1 AND 4
 OR json_type(j.value,'$.oldRating') IS NOT 'integer' OR json_type(j.value,'$.newRating') IS NOT 'integer' OR json_extract(j.value,'$.newRating') NOT BETWEEN 0 AND 2000
 OR json_type(j.value,'$.oldScrimsPlayed') IS NOT 'integer' OR json_type(j.value,'$.newScrimsPlayed') IS NOT 'integer' OR json_extract(j.value,'$.newScrimsPlayed')<>json_extract(j.value,'$.oldScrimsPlayed')+1
 OR json_type(j.value,'$.provisional') NOT IN('true','false') OR json_type(j.value,'$.provisional') IS NULL
 OR json_extract(j.value,'$.provisional')<>(json_extract(j.value,'$.newScrimsPlayed')<(SELECT provisional_scrims FROM season_rating_opening_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.revision=NEW.policy_revision))
 OR NOT EXISTS(SELECT 1 FROM scrim_intake_participants t WHERE t.league_id=NEW.league_id AND t.scrim_id=NEW.scrim_id AND t.tmid_number=json_extract(j.value,'$.tmidNumber'))
 OR NOT EXISTS(SELECT 1 FROM current_season_ffa_rating c WHERE c.league_id=NEW.league_id AND c.season_id=NEW.season_id AND c.tmid_number=json_extract(j.value,'$.tmidNumber')
 AND c.rating=json_extract(j.value,'$.oldRating') AND c.scrims_played=json_extract(j.value,'$.oldScrimsPlayed') AND c.effective_at<NEW.started_at)
 ) THEN RAISE(ABORT,'season_ffa_prior_changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM scrim_intake_sessions s JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 LEFT JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.scrim_id<>NEW.scrim_id AND s.policy='competitive' AND s.status<>'cancelled' AND v.rating_allowed=1 AND v.enabled=1
 AND COALESCE(a.started_at,s.created_at)<=NEW.closed_at
 AND NOT EXISTS(SELECT 1 FROM season_ffa_rating_applications x WHERE x.league_id=s.league_id AND x.scrim_id=s.scrim_id)
 AND EXISTS(SELECT 1 FROM scrim_intake_participants t JOIN scrim_intake_participants u ON u.league_id=t.league_id AND u.tmid_number=t.tmid_number WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id AND u.scrim_id=NEW.scrim_id)
 ) THEN RAISE(ABORT,'season_ffa_earlier_or_overlapping_scrim') END;
END;
CREATE TRIGGER season_ffa_rating_entry_guard BEFORE INSERT ON season_ffa_rating_entries BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_ffa_rating_applications a,json_each(a.updates_json) j
 WHERE a.league_id=NEW.league_id AND a.season_id=NEW.season_id AND a.scrim_id=NEW.scrim_id
 AND json_extract(j.value,'$.tmidNumber')=NEW.tmid_number AND json_extract(j.value,'$.oldRating')=NEW.prior_rating
 AND json_extract(j.value,'$.newRating')=NEW.rating AND json_extract(j.value,'$.position')=NEW.position
 AND json_extract(j.value,'$.provisional')=NEW.provisional AND json_extract(j.value,'$.newScrimsPlayed')=NEW.scrims_played AND a.closed_at=NEW.effective_at)
 THEN RAISE(ABORT,'season_ffa_prior_changed') END;
END;
CREATE TRIGGER season_ffa_rating_apply AFTER INSERT ON season_ffa_rating_applications BEGIN
 INSERT INTO season_ffa_rating_entries(league_id,season_id,tmid_number,scrim_id,scrims_played,prior_rating,rating,position,provisional,effective_at)
 SELECT NEW.league_id,NEW.season_id,json_extract(j.value,'$.tmidNumber'),NEW.scrim_id,json_extract(j.value,'$.newScrimsPlayed'),
 json_extract(j.value,'$.oldRating'),json_extract(j.value,'$.newRating'),json_extract(j.value,'$.position'),json_extract(j.value,'$.provisional'),NEW.closed_at FROM json_each(NEW.updates_json) j;
END;
CREATE TRIGGER season_ffa_application_no_update BEFORE UPDATE ON season_ffa_rating_applications BEGIN SELECT RAISE(ABORT,'season_ffa_rating_immutable'); END;
CREATE TRIGGER season_ffa_application_no_delete BEFORE DELETE ON season_ffa_rating_applications BEGIN SELECT RAISE(ABORT,'season_ffa_rating_immutable'); END;
CREATE TRIGGER season_ffa_entry_no_update BEFORE UPDATE ON season_ffa_rating_entries BEGIN SELECT RAISE(ABORT,'season_ffa_rating_immutable'); END;
CREATE TRIGGER season_ffa_entry_no_delete BEFORE DELETE ON season_ffa_rating_entries BEGIN SELECT RAISE(ABORT,'season_ffa_rating_immutable'); END;
