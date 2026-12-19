-- Candidate eligibility cache invalidation: evidence changes after award,
-- and closed potentially point-bearing scrims requiring review.
CREATE TRIGGER scrim_eligibility_session_generation AFTER UPDATE OF status,closed_at,evidence_revision ON scrim_intake_sessions
 WHEN (NEW.status IS NOT OLD.status OR NEW.closed_at IS NOT OLD.closed_at OR NEW.evidence_revision IS NOT OLD.evidence_revision)
 AND (NEW.status='closed' OR OLD.status='closed')
 AND EXISTS(SELECT 1 FROM season_competition_policies p WHERE p.league_id=NEW.league_id AND p.season_id=NEW.season_id AND json_type(p.policy_json,'$.scrimEligibilityPreview')='object')
 AND EXISTS(SELECT 1 FROM scrim_validity_bindings b JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision WHERE b.league_id=NEW.league_id AND b.scrim_id=NEW.scrim_id AND v.enabled=1 AND v.eligibility_points>0)
 BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 END;
CREATE TRIGGER scrim_eligibility_accepted_digest_generation AFTER UPDATE OF result_sha256 ON scrim_accepted_results
 WHEN NEW.result_sha256 IS NOT OLD.result_sha256 AND EXISTS(SELECT 1 FROM scrim_point_applications a WHERE a.league_id=NEW.league_id AND a.scrim_id=NEW.scrim_id)
 BEGIN
 INSERT INTO verification_config_generations(league_id,generation) VALUES(NEW.league_id,1) ON CONFLICT(league_id) DO UPDATE SET generation=generation+1;
 END;
-- Point applications reference the accepted result, so deletion is prohibited by FK.
