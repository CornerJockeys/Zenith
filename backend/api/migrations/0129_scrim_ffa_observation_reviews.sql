-- Independent FFA observation review. This is not scrim_accepted_results and grants no credit.
CREATE TABLE scrim_ffa_observation_reviews(
 league_id TEXT NOT NULL,scrim_id TEXT NOT NULL,evidence_revision INTEGER NOT NULL CHECK(evidence_revision>=0),
 plan_sha256 TEXT NOT NULL CHECK(length(plan_sha256)=64),validity_revision INTEGER NOT NULL CHECK(validity_revision>0),
 preview_sha256 TEXT NOT NULL CHECK(length(preview_sha256)=64),result_object_key TEXT NOT NULL,result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64),
 receipts_json TEXT NOT NULL CHECK(json_valid(receipts_json) AND json_type(receipts_json)='array' AND json_array_length(receipts_json) BETWEEN 2 AND 8),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,scrim_id,evidence_revision),
 FOREIGN KEY(league_id,scrim_id) REFERENCES scrim_validity_bindings(league_id,scrim_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER scrim_ffa_observation_review_guard BEFORE INSERT ON scrim_ffa_observation_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM scrim_intake_sessions s JOIN scrim_frozen_plans f ON f.league_id=s.league_id AND f.scrim_id=s.scrim_id
 JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id AND b.plan_sha256=f.plan_sha256
 JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision
 JOIN scrim_plan_activations a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id AND a.plan_sha256=f.plan_sha256
 WHERE s.league_id=NEW.league_id AND s.scrim_id=NEW.scrim_id AND s.policy='development' AND s.status='closed'
 AND b.season_id=s.season_id AND b.queue_key=s.queue_key AND b.policy=s.policy
 AND s.closed_at>=a.started_at AND NEW.recorded_at>=s.closed_at AND s.evidence_revision=NEW.evidence_revision
 AND f.plan_sha256=NEW.plan_sha256 AND b.revision=NEW.validity_revision AND json_extract(f.plan_json,'$.sidePolicyVersion')='ffa-slot-order-v1'
 AND v.enabled=1 AND v.team_size=1 AND v.rating_allowed=0 AND v.eligibility_points=0 AND json_extract(v.scoring_json,'$.method')='ffa_map_placement_v1'
 AND EXISTS(SELECT 1 FROM league_admins l WHERE l.league_id=s.league_id AND l.tmid_number=NEW.actor_tmid_number AND l.status='active')
 AND NOT EXISTS(SELECT 1 FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id AND t.tmid_number=NEW.actor_tmid_number)
 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id)
 AND NOT EXISTS(SELECT 1 FROM scrim_accepted_results x WHERE x.league_id=s.league_id AND x.scrim_id=s.scrim_id)
 AND (SELECT count(*) FROM scrim_intake_participants t WHERE t.league_id=s.league_id AND t.scrim_id=s.scrim_id)=4
 AND (SELECT count(*) FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id)=json_array_length(NEW.receipts_json)
 AND NOT EXISTS(SELECT 1 FROM scrim_recording_receipts r WHERE r.league_id=s.league_id AND r.scrim_id=s.scrim_id AND r.received_at<a.started_at)
 ) THEN RAISE(ABORT,'scrim_ffa_review_context_changed') END;
 SELECT CASE WHEN (SELECT count(DISTINCT json_extract(j.value,'$.receiptId')) FROM json_each(NEW.receipts_json) j)<>json_array_length(NEW.receipts_json)
 OR (SELECT count(DISTINCT json_extract(j.value,'$.tmidNumber')) FROM json_each(NEW.receipts_json) j)<2
 OR (SELECT count(DISTINCT json_extract(j.value,'$.rawSha256')) FROM json_each(NEW.receipts_json) j)<2
 OR EXISTS(SELECT 1 FROM json_each(NEW.receipts_json) j WHERE NOT EXISTS(
 SELECT 1 FROM scrim_recording_receipts r JOIN scrim_intake_participants t ON t.league_id=r.league_id AND t.scrim_id=r.scrim_id AND t.tmid_number=r.tmid_number
 WHERE r.league_id=NEW.league_id AND r.scrim_id=NEW.scrim_id AND r.receipt_id=json_extract(j.value,'$.receiptId')
 AND r.tmid_number=json_extract(j.value,'$.tmidNumber') AND r.raw_sha256=json_extract(j.value,'$.rawSha256')
 AND r.parsed_sha256=json_extract(j.value,'$.parsedSha256') AND r.status='parsed' AND r.archived_at IS NOT NULL))
 THEN RAISE(ABORT,'scrim_ffa_review_receipts_changed') END;
END;
CREATE TRIGGER scrim_ffa_observation_review_no_update BEFORE UPDATE ON scrim_ffa_observation_reviews BEGIN SELECT RAISE(ABORT,'scrim_ffa_review_immutable'); END;
CREATE TRIGGER scrim_ffa_observation_review_no_delete BEFORE DELETE ON scrim_ffa_observation_reviews BEGIN SELECT RAISE(ABORT,'scrim_ffa_review_immutable'); END;
