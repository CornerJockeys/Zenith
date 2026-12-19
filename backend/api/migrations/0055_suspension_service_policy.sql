-- Enforce the season-effective service policy at the same atomic write boundary
-- as the existing case/fixture/generation checks. No policy means existing
-- explicit staff review remains valid; no new automatic default is invented.
CREATE TRIGGER suspension_match_credit_policy_guard BEFORE INSERT ON competition_suspension_match_credits BEGIN
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM league_competition_events e
  JOIN season_competition_policies p ON p.league_id=e.league_id AND p.season_id=e.season_id AND p.revision=NEW.policy_revision
  WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND e.source_kind='ncp'
  AND json_extract(p.policy_json,'$.suspensionService.countNcp')=0
 ) THEN RAISE(ABORT,'suspension_service_policy_ncp_disabled') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM league_competition_events e
  JOIN season_competition_policies p ON p.league_id=e.league_id AND p.season_id=e.season_id AND p.revision=NEW.policy_revision
  JOIN competition_suspensions target ON target.league_id=NEW.league_id AND target.suspension_id=NEW.suspension_id
  WHERE e.event_id=NEW.event_id AND e.league_id=NEW.league_id AND json_extract(p.policy_json,'$.suspensionService.overlap')='consecutive'
  AND (
   EXISTS(SELECT 1 FROM competition_suspension_match_credits c JOIN competition_suspensions s ON s.league_id=c.league_id AND s.suspension_id=c.suspension_id
    WHERE c.league_id=NEW.league_id AND c.match_id=NEW.match_id AND s.tmid_number=target.tmid_number)
   OR EXISTS(SELECT 1 FROM competition_suspensions s JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id
    WHERE s.league_id=target.league_id AND s.tmid_number=target.tmid_number AND s.starts_at<=e.scheduled_start_at
    AND (s.starts_at<target.starts_at OR s.starts_at=target.starts_at AND (s.recorded_at<target.recorded_at OR s.recorded_at=target.recorded_at AND s.suspension_id<target.suspension_id))
    AND NOT EXISTS(SELECT 1 FROM competition_suspension_releases r WHERE r.league_id=s.league_id AND r.suspension_id=s.suspension_id AND r.released_at<=e.scheduled_start_at)
    AND (SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id AND c.recorded_at<=e.scheduled_start_at)<t.required_matches)
  )
 ) THEN RAISE(ABORT,'suspension_service_consecutive_case_required') END;
END;
