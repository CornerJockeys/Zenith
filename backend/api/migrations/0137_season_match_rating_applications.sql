-- S1 independent match stream foundation. Neither policy nor results can
-- be inserted until authority, approved method and chronological coverage
-- are commissioned. Never drop these locks to enable a staging deployment.
CREATE TABLE season_match_rating_policies(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision=1),
 opening_revision INTEGER NOT NULL CHECK(opening_revision=1),
 policy_json TEXT NOT NULL CHECK(json_valid(policy_json) AND json_type(policy_json)='object' AND length(policy_json)<=8000),
 provisional_matches INTEGER NOT NULL CHECK(provisional_matches BETWEEN 1 AND 1000000),
 actor_tmid_number INTEGER NOT NULL,reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>0),
 PRIMARY KEY(league_id,season_id,revision),
 FOREIGN KEY(league_id,season_id,opening_revision) REFERENCES season_rating_opening_policies(league_id,season_id,revision),
 FOREIGN KEY(league_id,actor_tmid_number) REFERENCES player_records(league_id,tmid_number)
);
CREATE TRIGGER season_match_rating_policy_uncommissioned BEFORE INSERT ON season_match_rating_policies BEGIN
 SELECT RAISE(ABORT,'season_match_rating_policy_uncommissioned');
END;
CREATE TRIGGER season_match_rating_policy_guard BEFORE INSERT ON season_match_rating_policies BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM seasons s JOIN league_admins a ON a.league_id=s.league_id
 WHERE s.league_id=NEW.league_id AND s.season_id=NEW.season_id AND s.status IN('planned','registration','active')
 AND (s.ends_at IS NULL OR s.ends_at>NEW.recorded_at) AND a.tmid_number=NEW.actor_tmid_number AND a.status='active')
 OR json_extract(NEW.policy_json,'$.method') IS NOT 'opponent_pairwise_placement_candidate_v1'
 OR json_type(NEW.policy_json,'$.provisionalMatches') IS NOT 'integer'
 OR json_extract(NEW.policy_json,'$.provisionalMatches')<>NEW.provisional_matches
 THEN RAISE(ABORT,'season_match_rating_policy_invalid') END;
END;
CREATE TABLE season_match_rating_applications(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,match_id TEXT NOT NULL,event_id INTEGER NOT NULL,
 policy_revision INTEGER NOT NULL CHECK(policy_revision=1),source_id TEXT NOT NULL,
 result_sha256 TEXT NOT NULL CHECK(length(result_sha256)=64 AND result_sha256 NOT GLOB '*[^0-9a-f]*'),
 performance_sha256 TEXT NOT NULL CHECK(length(performance_sha256)=64 AND performance_sha256 NOT GLOB '*[^0-9a-f]*'),
 started_at INTEGER NOT NULL CHECK(started_at>0),closed_at INTEGER NOT NULL CHECK(closed_at>=started_at),
 applied_at INTEGER NOT NULL CHECK(applied_at>=closed_at),
 updates_json TEXT NOT NULL CHECK(json_valid(updates_json) AND json_type(updates_json)='array' AND json_array_length(updates_json) BETWEEN 4 AND 8 AND length(updates_json)<=64000),
 PRIMARY KEY(league_id,match_id),UNIQUE(event_id),UNIQUE(league_id,season_id,match_id),
 FOREIGN KEY(event_id) REFERENCES league_competition_events(event_id),
 FOREIGN KEY(league_id,match_id) REFERENCES matches(league_id,match_id),
 FOREIGN KEY(league_id,season_id,policy_revision) REFERENCES season_match_rating_policies(league_id,season_id,revision)
);
CREATE INDEX season_match_rating_applications_season ON season_match_rating_applications(league_id,season_id,closed_at);
CREATE TABLE season_match_rating_entries(
 league_id TEXT NOT NULL,season_id TEXT NOT NULL,tmid_number INTEGER NOT NULL,match_id TEXT NOT NULL,
 matches_played INTEGER NOT NULL CHECK(matches_played>0),rounds_played INTEGER NOT NULL CHECK(rounds_played BETWEEN 1 AND 1000),
 prior_rating INTEGER NOT NULL CHECK(prior_rating BETWEEN 0 AND 2000),rating INTEGER NOT NULL CHECK(rating BETWEEN 0 AND 2000),
 provisional INTEGER NOT NULL CHECK(provisional IN(0,1)),effective_at INTEGER NOT NULL CHECK(effective_at>0),
 PRIMARY KEY(league_id,season_id,tmid_number,matches_played),UNIQUE(league_id,match_id,tmid_number),
 FOREIGN KEY(league_id,season_id,match_id) REFERENCES season_match_rating_applications(league_id,season_id,match_id),
 FOREIGN KEY(league_id,season_id,tmid_number) REFERENCES season_rating_seeds(league_id,season_id,tmid_number)
);
CREATE VIEW current_season_match_rating AS
 SELECT s.league_id,s.season_id,s.tmid_number,COALESCE(e.rating,s.rating) AS rating,
 COALESCE(e.matches_played,s.matches_played) AS matches_played,COALESCE(e.provisional,1) AS provisional,
 COALESCE(e.effective_at,s.recorded_at) AS effective_at
 FROM season_rating_seeds s LEFT JOIN season_match_rating_entries e
 ON e.league_id=s.league_id AND e.season_id=s.season_id AND e.tmid_number=s.tmid_number
 AND e.matches_played=(SELECT MAX(x.matches_played) FROM season_match_rating_entries x WHERE x.league_id=s.league_id AND x.season_id=s.season_id AND x.tmid_number=s.tmid_number);
-- A correction can change every downstream opponent expectation. Fence the
-- season, not only the participants of the replaced event. Unscoped, NCP,
-- administrative and superseded sources are never candidates for this version.
CREATE VIEW stale_season_match_rating AS
 SELECT DISTINCT a.league_id,a.season_id FROM season_match_rating_applications a
 LEFT JOIN league_competition_events e ON e.event_id=a.event_id
 LEFT JOIN match_publications p ON p.league_id=a.league_id AND p.match_id=a.match_id AND p.publication_id=a.source_id
 WHERE e.league_id IS NOT a.league_id OR e.match_id IS NOT a.match_id OR e.season_id IS NOT a.season_id
 OR e.scope_origin IS NOT 'at_source' OR e.source_kind IS NOT 'publication' OR e.source_id IS NOT a.source_id
 OR p.result_sha256 IS NOT a.result_sha256 OR p.publication_method IS NOT 'normal' OR p.verifier_status IS NOT 'pass'
 OR (SELECT count(*) FROM league_competition_events b WHERE b.league_id=a.league_id AND b.match_id=a.match_id)<>1
 OR EXISTS(SELECT 1 FROM current_match_result_replacements r WHERE r.event_id=a.event_id)
 OR EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=a.league_id AND h.target_kind='match' AND h.target_id=a.match_id);
CREATE TRIGGER season_match_rating_uncommissioned BEFORE INSERT ON season_match_rating_applications BEGIN
 SELECT RAISE(ABORT,'season_match_rating_uncommissioned');
END;
-- Necessary but not sufficient: later authority adapter must verify actual
-- round/participant evidence, independently hash its canonical artifact,
-- approve performance policy and prove chronological/complete coverage.
CREATE TRIGGER season_match_rating_application_guard BEFORE INSERT ON season_match_rating_applications BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM league_competition_events e
 JOIN match_publications p ON p.league_id=e.league_id AND p.match_id=e.match_id AND p.publication_id=e.source_id
 JOIN season_match_rating_policies q ON q.league_id=e.league_id AND q.season_id=e.season_id AND q.revision=NEW.policy_revision
 JOIN seasons s ON s.league_id=e.league_id AND s.season_id=e.season_id
 WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.season_id=NEW.season_id AND e.match_id=NEW.match_id
 AND e.scope_origin='at_source' AND e.source_kind='publication' AND e.source_id=NEW.source_id AND e.scheduled_start_at>0
 AND p.result_sha256=NEW.result_sha256 AND p.publication_method='normal' AND p.verifier_status='pass'
 AND p.published_at=e.source_recorded_at AND p.published_at>=NEW.closed_at AND p.published_at<=NEW.applied_at
 AND s.status='active' AND (s.ends_at IS NULL OR NEW.closed_at<s.ends_at) AND q.recorded_at<NEW.started_at
 AND (SELECT count(*) FROM league_competition_events x WHERE x.league_id=e.league_id AND x.match_id=e.match_id)=1
 AND NOT EXISTS(SELECT 1 FROM current_match_result_replacements r WHERE r.event_id=e.event_id)
 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=e.league_id AND h.target_kind='match' AND h.target_id=e.match_id)
 ) OR EXISTS(SELECT 1 FROM stale_season_match_rating h WHERE h.league_id=NEW.league_id AND h.season_id=NEW.season_id)
 THEN RAISE(ABORT,'season_match_rating_context_changed') END;
 SELECT CASE WHEN (SELECT count(DISTINCT json_extract(j.value,'$.tmidNumber')) FROM json_each(NEW.updates_json) j)<>json_array_length(NEW.updates_json)
 OR EXISTS(SELECT 1 FROM json_each(NEW.updates_json) j WHERE
 json_type(j.value,'$.tmidNumber') IS NOT 'integer' OR json_extract(j.value,'$.tmidNumber')<=0
 OR json_type(j.value,'$.oldRating') IS NOT 'integer' OR json_type(j.value,'$.newRating') IS NOT 'integer' OR json_extract(j.value,'$.newRating') NOT BETWEEN 0 AND 2000
 OR json_type(j.value,'$.oldMatchesPlayed') IS NOT 'integer' OR json_type(j.value,'$.newMatchesPlayed') IS NOT 'integer'
 OR json_extract(j.value,'$.newMatchesPlayed')<>json_extract(j.value,'$.oldMatchesPlayed')+1
 OR json_type(j.value,'$.roundsPlayed') IS NOT 'integer' OR json_extract(j.value,'$.roundsPlayed') NOT BETWEEN 1 AND 1000
 OR json_type(j.value,'$.comparisons') IS NOT 'integer' OR json_extract(j.value,'$.comparisons')<>2*json_extract(j.value,'$.roundsPlayed')
 OR json_type(j.value,'$.provisional') IS NULL OR json_type(j.value,'$.provisional') NOT IN('true','false')
 OR json_extract(j.value,'$.provisional')<>(json_extract(j.value,'$.newMatchesPlayed')<(SELECT provisional_matches FROM season_match_rating_policies q WHERE q.league_id=NEW.league_id AND q.season_id=NEW.season_id AND q.revision=NEW.policy_revision))
 OR NOT EXISTS(SELECT 1 FROM current_season_match_rating c WHERE c.league_id=NEW.league_id AND c.season_id=NEW.season_id AND c.tmid_number=json_extract(j.value,'$.tmidNumber')
 AND c.rating=json_extract(j.value,'$.oldRating') AND c.matches_played=json_extract(j.value,'$.oldMatchesPlayed') AND c.effective_at<NEW.started_at)
 ) THEN RAISE(ABORT,'season_match_rating_prior_changed') END;
END;
CREATE TRIGGER season_match_rating_entry_guard BEFORE INSERT ON season_match_rating_entries BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM season_match_rating_applications a,json_each(a.updates_json) j
 WHERE a.league_id=NEW.league_id AND a.season_id=NEW.season_id AND a.match_id=NEW.match_id
 AND json_extract(j.value,'$.tmidNumber')=NEW.tmid_number AND json_extract(j.value,'$.oldRating')=NEW.prior_rating
 AND json_extract(j.value,'$.newRating')=NEW.rating AND json_extract(j.value,'$.newMatchesPlayed')=NEW.matches_played
 AND json_extract(j.value,'$.roundsPlayed')=NEW.rounds_played AND json_extract(j.value,'$.provisional')=NEW.provisional AND a.closed_at=NEW.effective_at)
 THEN RAISE(ABORT,'season_match_rating_prior_changed') END;
END;
CREATE TRIGGER season_match_rating_apply AFTER INSERT ON season_match_rating_applications BEGIN
 INSERT INTO season_match_rating_entries(league_id,season_id,tmid_number,match_id,matches_played,rounds_played,prior_rating,rating,provisional,effective_at)
 SELECT NEW.league_id,NEW.season_id,json_extract(j.value,'$.tmidNumber'),NEW.match_id,json_extract(j.value,'$.newMatchesPlayed'),json_extract(j.value,'$.roundsPlayed'),json_extract(j.value,'$.oldRating'),json_extract(j.value,'$.newRating'),json_extract(j.value,'$.provisional'),NEW.closed_at FROM json_each(NEW.updates_json) j;
END;
CREATE TRIGGER season_match_policy_no_update BEFORE UPDATE ON season_match_rating_policies BEGIN SELECT RAISE(ABORT,'season_match_rating_immutable'); END;
CREATE TRIGGER season_match_policy_no_delete BEFORE DELETE ON season_match_rating_policies BEGIN SELECT RAISE(ABORT,'season_match_rating_immutable'); END;
CREATE TRIGGER season_match_application_no_update BEFORE UPDATE ON season_match_rating_applications BEGIN SELECT RAISE(ABORT,'season_match_rating_immutable'); END;
CREATE TRIGGER season_match_application_no_delete BEFORE DELETE ON season_match_rating_applications BEGIN SELECT RAISE(ABORT,'season_match_rating_immutable'); END;
CREATE TRIGGER season_match_entry_no_update BEFORE UPDATE ON season_match_rating_entries BEGIN SELECT RAISE(ABORT,'season_match_rating_immutable'); END;
CREATE TRIGGER season_match_entry_no_delete BEFORE DELETE ON season_match_rating_entries BEGIN SELECT RAISE(ABORT,'season_match_rating_immutable'); END;
