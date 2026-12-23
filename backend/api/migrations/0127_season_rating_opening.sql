-- S1 season rating opening records. Kept separate from legacy round-based Elo.
-- One explicitly approved policy per season until a correction/revision workflow exists.
CREATE TABLE season_rating_opening_policies(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision=1),
 placement_json TEXT NOT NULL CHECK(json_valid(placement_json) AND json_type(placement_json)='object'),
 ffa_json TEXT NOT NULL CHECK(json_valid(ffa_json) AND json_type(ffa_json)='object'),
 provisional_scrims INTEGER NOT NULL CHECK(provisional_scrims BETWEEN 1 AND 1000000),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id) REFERENCES seasons(league_id,season_id),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER season_rating_opening_policy_guard BEFORE INSERT ON season_rating_opening_policies BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s JOIN league_admins a ON a.league_id=s.league_id
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('planned','registration','active')
 AND (s.ends_at IS NULL OR s.ends_at>NEW.recorded_at) AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=NEW.league_id AND l.season_id=NEW.season_id)
 OR json_extract(NEW.placement_json,'$.method') IS NOT 'zenith_trophy_cotd_v1'
 OR json_extract(NEW.ffa_json,'$.method') IS NOT 'ffa_pairwise_scrim_v1'
 THEN RAISE(ABORT,'season_rating_opening_conflict') END;
END;
CREATE TRIGGER season_rating_opening_policy_no_update BEFORE UPDATE ON season_rating_opening_policies BEGIN SELECT RAISE(ABORT,'season_rating_opening_immutable'); END;
CREATE TRIGGER season_rating_opening_policy_no_delete BEFORE DELETE ON season_rating_opening_policies BEGIN SELECT RAISE(ABORT,'season_rating_opening_immutable'); END;
-- Blocks legacy fixed-round seeds only for a season explicitly enrolled in the new model.
CREATE TRIGGER season_rating_legacy_seed_fence BEFORE INSERT ON scrim_elo_ledger WHEN NEW.entry_kind='seed' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM season_rating_opening_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id)
 THEN RAISE(ABORT,'season_rating_opening_conflict') END;
END;

CREATE TABLE season_rating_seeds(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,
 policy_revision INTEGER NOT NULL CHECK(policy_revision=1),
 rating INTEGER NOT NULL CHECK(rating BETWEEN 0 AND 2000 AND rating%5=0),
 salary_half_units INTEGER NOT NULL CHECK(salary_half_units=rating/5),
 scrims_played INTEGER NOT NULL DEFAULT 0 CHECK(scrims_played=0),
 matches_played INTEGER NOT NULL DEFAULT 0 CHECK(matches_played=0),
 evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json)='object'),
 evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64 AND evidence_sha256 NOT GLOB '*[^0-9a-f]*'),
 preview_json TEXT NOT NULL CHECK(json_valid(preview_json) AND json_type(preview_json)='object'),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,season_id,tmid_number),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_rating_opening_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,tmid_number) REFERENCES player_records(league_id,tmid_number),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER season_rating_seed_guard BEFORE INSERT ON season_rating_seeds BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s JOIN player_records r ON r.league_id=s.league_id AND r.tmid_number=NEW.tmid_number
 JOIN season_rating_opening_policies p ON p.league_id=s.league_id AND p.season_id=s.season_id AND p.revision=NEW.policy_revision
 JOIN league_admins a ON a.league_id=s.league_id AND a.tmid_number=NEW.actor_tmid_number
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('registration','active')
 AND (s.ends_at IS NULL OR s.ends_at>NEW.recorded_at) AND p.recorded_at<=NEW.recorded_at
 AND r.membership_status='active' AND a.status='active'
 AND lower(r.tm_account_id)=json_extract(NEW.evidence_json,'$.accountId')
 AND json_extract(NEW.evidence_json,'$.source')='tmio_staff_reviewed'
 AND json_type(NEW.evidence_json,'$.observedAt')='integer'
 AND json_extract(NEW.evidence_json,'$.observedAt') BETWEEN NEW.recorded_at-json_extract(p.placement_json,'$.maxEvidenceAgeDays')*86400 AND NEW.recorded_at
 AND json_extract(NEW.preview_json,'$.status')='candidate'
 AND json_extract(NEW.preview_json,'$.candidate.rating')=NEW.rating
 AND json_extract(NEW.preview_json,'$.candidate.salaryHalfUnits')=NEW.salary_half_units
 AND json_extract(NEW.preview_json,'$.asOf')=NEW.recorded_at
 )
 OR EXISTS(SELECT 1 FROM player_salary_history h WHERE h.league_id=NEW.league_id AND h.tmid_number=NEW.tmid_number)
 OR EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=NEW.league_id AND l.tmid_number=NEW.tmid_number)
 OR EXISTS(SELECT 1 FROM season_rating_seeds x WHERE x.league_id=NEW.league_id AND x.tmid_number=NEW.tmid_number)
 THEN RAISE(ABORT,'season_rating_seed_conflict') END;
END;
-- Same SQLite statement: either seed and salary revision one both commit, or neither.
CREATE TRIGGER season_rating_seed_salary AFTER INSERT ON season_rating_seeds BEGIN
 INSERT INTO player_salary_history(league_id,season_id,tmid_number,revision,effective_at,salary_half_units,actor_tmid_number,reason,recorded_at)
 VALUES(NEW.league_id,NEW.season_id,NEW.tmid_number,1,NEW.recorded_at,NEW.salary_half_units,NEW.actor_tmid_number,NEW.reason,NEW.recorded_at);
END;
CREATE TRIGGER season_rating_seed_no_update BEFORE UPDATE ON season_rating_seeds BEGIN SELECT RAISE(ABORT,'season_rating_seed_immutable'); END;
CREATE TRIGGER season_rating_seed_no_delete BEFORE DELETE ON season_rating_seeds BEGIN SELECT RAISE(ABORT,'season_rating_seed_immutable'); END;
