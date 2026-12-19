-- Close the registration/read race at the atomic participant insert.
-- Use the immutable registration timestamp, not evidence arrival or upload time.
CREATE TRIGGER scrim_participant_moderation_guard BEFORE INSERT ON scrim_intake_participants BEGIN
 SELECT CASE WHEN EXISTS(
 SELECT 1 FROM scrim_intake_sessions i JOIN competition_suspensions s ON s.league_id=i.league_id AND s.tmid_number=NEW.tmid_number
 WHERE i.league_id=NEW.league_id AND i.scrim_id=NEW.scrim_id AND s.scope IN('scrims','both')
 AND s.starts_at<=i.created_at AND (s.ends_at IS NULL OR s.ends_at>i.created_at)
 AND NOT EXISTS(SELECT 1 FROM competition_suspension_releases r WHERE r.league_id=s.league_id AND r.suspension_id=s.suspension_id AND r.released_at<=i.created_at)
 AND NOT EXISTS(SELECT 1 FROM competition_suspension_match_terms t WHERE t.league_id=s.league_id AND t.suspension_id=s.suspension_id AND t.required_matches<=(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=t.league_id AND c.suspension_id=t.suspension_id AND c.recorded_at<=i.created_at))
 ) THEN RAISE(ABORT,'scrim_participant_suspended') END;
END;
