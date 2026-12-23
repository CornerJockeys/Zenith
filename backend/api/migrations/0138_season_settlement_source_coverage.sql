-- S1 EOS reconciliation: metadata consistency is necessary, never evidence
-- authority. Existing unconditional closing/rating locks stay installed.
CREATE VIEW season_settlement_match_coverage AS
 SELECT m.league_id,m.season_id,m.match_id,
 CASE
 WHEN m.status='cancelled' AND (e.event_id IS NOT NULL OR a.match_id IS NOT NULL) THEN 'cancelled_with_activity'
 WHEN m.status='cancelled' THEN 'cancelled'
 WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=m.league_id AND h.target_kind='match' AND h.target_id=m.match_id) THEN 'correction_held'
 WHEN e.event_id IS NULL THEN 'event_missing'
 WHEN (SELECT count(*) FROM league_competition_events x WHERE x.league_id=m.league_id AND x.match_id=m.match_id)<>1 THEN 'multiple_events'
 WHEN e.season_id IS NOT m.season_id OR e.scope_origin IS NOT 'at_source'
 OR e.scheduled_start_at IS NULL OR z.starts_at IS NULL OR z.ends_at IS NULL
 OR e.scheduled_start_at<z.starts_at OR e.scheduled_start_at>=z.ends_at
 OR e.home_team_key IS NULL OR e.away_team_key IS NULL OR e.home_team_key=e.away_team_key OR e.schedule_version IS NULL THEN 'scope_unconfirmed'
 WHEN EXISTS(SELECT 1 FROM current_match_result_replacements r WHERE r.event_id=e.event_id) THEN 'replacement_requires_replay'
 WHEN e.source_kind='ncp' AND EXISTS(SELECT 1 FROM ncp_withdrawal_decisions w WHERE w.league_id=m.league_id AND w.match_id=m.match_id) THEN 'ncp_withdrawn'
 WHEN e.source_kind='ncp' AND a.match_id IS NOT NULL THEN 'unexpected_rating'
 WHEN e.source_kind='ncp' THEN
 CASE WHEN EXISTS(
 SELECT 1 FROM match_outcome_events o JOIN match_ncp_cases n
 ON n.league_id=o.league_id AND n.match_id=o.match_id AND n.case_id=o.source_id
 WHERE o.league_id=m.league_id AND o.match_id=m.match_id AND o.source_id=e.source_id AND o.outcome_type='ncp'
 AND o.created_at=e.source_recorded_at AND n.status='processed' AND n.schedule_version=e.schedule_version
 AND n.penalized_team_key=o.penalized_team_key AND o.penalized_team_key IN(e.home_team_key,e.away_team_key)
 AND n.resolved_at IS NOT NULL AND n.resolved_at<z.ends_at AND o.created_at<z.ends_at
 AND (SELECT count(*) FROM match_ncp_votes v WHERE v.league_id=n.league_id AND v.case_id=n.case_id)=2
 AND (SELECT count(DISTINCT v.actor_tmid_number) FROM match_ncp_votes v WHERE v.league_id=n.league_id AND v.case_id=n.case_id AND v.response='accepted' AND v.team_key IN(e.home_team_key,e.away_team_key))=2
 AND (SELECT count(DISTINCT v.team_key) FROM match_ncp_votes v WHERE v.league_id=n.league_id AND v.case_id=n.case_id AND v.response='accepted' AND v.team_key IN(e.home_team_key,e.away_team_key))=2
 ) THEN 'ncp_metadata_only' ELSE 'ncp_unconfirmed' END
 WHEN e.source_kind IS NOT 'publication' OR p.publication_id IS NULL OR p.publication_method IS NOT 'normal'
 OR p.verifier_status IS NOT 'pass' OR p.result_sha256 IS NULL OR length(p.result_sha256)<>64
 OR p.result_sha256 GLOB '*[^0-9a-f]*' OR p.published_at IS NOT e.source_recorded_at THEN 'publication_unconfirmed'
 WHEN a.match_id IS NULL THEN 'rating_missing'
 WHEN a.season_id IS NOT m.season_id OR a.event_id IS NOT e.event_id OR a.source_id IS NOT e.source_id
 OR a.result_sha256 IS NOT p.result_sha256 THEN 'rating_source_mismatch'
 WHEN a.started_at<z.starts_at OR a.closed_at>=z.ends_at THEN 'rating_outside_cutoff'
 WHEN (SELECT count(*) FROM season_match_rating_entries x WHERE x.league_id=a.league_id AND x.season_id=a.season_id AND x.match_id=a.match_id)<>json_array_length(a.updates_json) THEN 'rating_entries_incomplete'
 ELSE 'rated_metadata_only' END AS coverage_status
 FROM matches m JOIN seasons z ON z.league_id=m.league_id AND z.season_id=m.season_id
 LEFT JOIN league_competition_events e ON e.event_id=(SELECT min(x.event_id) FROM league_competition_events x WHERE x.league_id=m.league_id AND x.match_id=m.match_id)
 LEFT JOIN match_publications p ON p.league_id=m.league_id AND p.match_id=m.match_id AND p.publication_id=e.source_id
 LEFT JOIN season_match_rating_applications a ON a.league_id=m.league_id AND a.match_id=m.match_id;

CREATE VIEW season_settlement_scrim_coverage AS
 SELECT s.league_id,s.season_id,s.scrim_id,
 CASE
 WHEN s.policy<>'competitive' AND a.scrim_id IS NOT NULL THEN 'unexpected_rating'
 WHEN s.policy<>'competitive' THEN 'excluded_noncompetitive'
 WHEN s.status='cancelled' AND (r.scrim_id IS NOT NULL OR a.scrim_id IS NOT NULL) THEN 'cancelled_with_activity'
 WHEN s.status='cancelled' THEN 'cancelled'
 WHEN EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=s.league_id AND h.target_kind='scrim' AND h.target_id=s.scrim_id) THEN 'correction_held'
 WHEN s.status<>'closed' THEN 'session_unclosed'
 WHEN r.scrim_id IS NULL OR r.result_sha256 IS NULL OR length(r.result_sha256)<>64 OR r.result_sha256 GLOB '*[^0-9a-f]*' THEN 'accepted_result_missing'
 WHEN a.scrim_id IS NULL THEN 'rating_missing'
 WHEN a.season_id IS NOT s.season_id OR a.result_sha256 IS NOT r.result_sha256 OR a.evidence_revision IS NOT s.evidence_revision OR a.closed_at IS NOT s.closed_at THEN 'rating_source_mismatch'
 WHEN z.starts_at IS NULL OR z.ends_at IS NULL OR a.started_at<z.starts_at OR a.closed_at>=z.ends_at THEN 'rating_outside_cutoff'
 WHEN (SELECT count(*) FROM season_ffa_rating_entries x WHERE x.league_id=a.league_id AND x.season_id=a.season_id AND x.scrim_id=a.scrim_id)<>4 THEN 'rating_entries_incomplete'
 ELSE 'rated_metadata_only' END AS coverage_status
 FROM scrim_intake_sessions s JOIN seasons z ON z.league_id=s.league_id AND z.season_id=s.season_id
 LEFT JOIN scrim_accepted_results r ON r.league_id=s.league_id AND r.scrim_id=s.scrim_id
 LEFT JOIN season_ffa_rating_applications a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id;

-- Explicitly include unscoped/cross-season applications and season-wide
-- stale-history fences. A clean metadata report is still NOT complete coverage.
-- D1 permits at most five SELECT terms in any compound statement.
CREATE VIEW season_settlement_scope_gaps AS
 SELECT league_id,season_id,'match' AS stream,coverage_status AS reason FROM season_settlement_match_coverage
 WHERE coverage_status NOT IN('cancelled','ncp_metadata_only','rated_metadata_only')
 UNION ALL SELECT league_id,season_id,'scrim',coverage_status FROM season_settlement_scrim_coverage
 WHERE coverage_status NOT IN('cancelled','excluded_noncompetitive','rated_metadata_only')
 UNION ALL SELECT e.league_id,e.season_id,'match','event_scope_mismatch' FROM league_competition_events e
 WHERE e.season_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM matches m WHERE m.league_id=e.league_id AND m.season_id=e.season_id AND m.match_id=e.match_id)
 UNION ALL SELECT a.league_id,a.season_id,'match','application_scope_mismatch' FROM season_match_rating_applications a
 WHERE NOT EXISTS(SELECT 1 FROM matches m WHERE m.league_id=a.league_id AND m.season_id=a.season_id AND m.match_id=a.match_id)
 UNION ALL SELECT a.league_id,a.season_id,'scrim','application_scope_mismatch' FROM season_ffa_rating_applications a
 WHERE NOT EXISTS(SELECT 1 FROM scrim_intake_sessions s WHERE s.league_id=a.league_id AND s.season_id=a.season_id AND s.scrim_id=a.scrim_id)
;
CREATE VIEW season_settlement_source_gaps AS
 SELECT league_id,season_id,stream,reason FROM season_settlement_scope_gaps
 UNION ALL SELECT league_id,season_id,'match','stale_history' FROM stale_season_match_rating
 UNION ALL SELECT league_id,season_id,'scrim','stale_history' FROM stale_season_ffa_rating;

-- New necessary match-side constraints alongside the existing FFA and
-- unconditional closing locks. No input supplied by staff becomes authority.
CREATE TRIGGER season_closing_match_coverage_guard BEFORE INSERT ON season_closing_records BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM season_settlement_source_gaps g WHERE g.league_id=NEW.league_id AND g.season_id=NEW.season_id)
 OR NOT EXISTS(SELECT 1 FROM season_match_rating_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND p.recorded_at<NEW.cutoff_at)
 OR EXISTS(SELECT 1 FROM json_each(NEW.input_json,'$.players') j WHERE NOT EXISTS(
 SELECT 1 FROM current_season_match_rating m WHERE m.league_id=NEW.league_id AND m.season_id=NEW.season_id AND m.tmid_number=json_extract(j.value,'$.tmidNumber')
 AND m.rating=json_extract(j.value,'$.matches.rating') AND m.matches_played=json_extract(j.value,'$.matches.samples') AND m.effective_at<NEW.cutoff_at
 ))
 THEN RAISE(ABORT,'season_closing_match_coverage_unconfirmed') END;
END;

-- Recheck a previously stored closing's exact stream states and scope before
-- downstream delivery or carry-forward. Never reinterpret a late result as zero.
CREATE VIEW season_closing_source_gaps AS
 SELECT c.league_id,c.season_id,c.revision FROM season_closing_records c
 WHERE EXISTS(SELECT 1 FROM season_settlement_source_gaps g WHERE g.league_id=c.league_id AND g.season_id=c.season_id)
 OR NOT EXISTS(SELECT 1 FROM season_match_rating_policies p WHERE p.league_id=c.league_id AND p.season_id=c.season_id AND p.recorded_at<c.cutoff_at)
 OR (SELECT count(*) FROM season_rating_seeds s WHERE s.league_id=c.league_id AND s.season_id=c.season_id)<>json_array_length(c.input_json,'$.players')
 OR EXISTS(SELECT 1 FROM json_each(c.input_json,'$.players') j WHERE NOT EXISTS(
 SELECT 1 FROM season_rating_seeds s
 JOIN current_season_match_rating m ON m.league_id=s.league_id AND m.season_id=s.season_id AND m.tmid_number=s.tmid_number
 JOIN current_season_ffa_rating f ON f.league_id=s.league_id AND f.season_id=s.season_id AND f.tmid_number=s.tmid_number
 WHERE s.league_id=c.league_id AND s.season_id=c.season_id AND s.tmid_number=json_extract(j.value,'$.tmidNumber')
 AND s.rating=json_extract(j.value,'$.openingRating')
 AND m.rating=json_extract(j.value,'$.matches.rating') AND m.matches_played=json_extract(j.value,'$.matches.samples') AND m.effective_at<c.cutoff_at
 AND f.rating=json_extract(j.value,'$.scrims.rating') AND f.scrims_played=json_extract(j.value,'$.scrims.samples') AND f.effective_at<c.cutoff_at
 ));
CREATE TRIGGER season_archive_delivery_source_coverage_guard BEFORE INSERT ON season_archive_deliveries WHEN EXISTS(
 SELECT 1 FROM season_closing_source_gaps g WHERE g.league_id=NEW.league_id AND g.season_id=NEW.season_id AND g.revision=NEW.revision
) BEGIN SELECT RAISE(ABORT,'season_archive_context_changed'); END;
CREATE TRIGGER season_carry_forward_source_coverage_guard BEFORE INSERT ON season_rating_carry_forward_links WHEN EXISTS(
 SELECT 1 FROM season_closing_source_gaps g WHERE g.league_id=NEW.league_id AND g.season_id=NEW.source_season_id AND g.revision=NEW.source_revision
) BEGIN SELECT RAISE(ABORT,'season_carry_forward_context_changed'); END;
CREATE TRIGGER season_rating_seed_carry_forward_source_coverage_guard BEFORE INSERT ON season_rating_seeds
 WHEN json_extract(NEW.evidence_json,'$.source')='season_closing_carry_forward' AND EXISTS(
 SELECT 1 FROM season_closing_source_gaps g WHERE g.league_id=NEW.league_id AND g.season_id=json_extract(NEW.evidence_json,'$.sourceSeasonId') AND g.revision=json_extract(NEW.evidence_json,'$.sourceRevision')
) BEGIN SELECT RAISE(ABORT,'season_carry_forward_context_changed'); END;
