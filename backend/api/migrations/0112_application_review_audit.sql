-- Reuse the existing operations audit log. Record staff decisions atomically
-- with their application update; no applicant identity, answers, age or note copy.
CREATE TRIGGER audit_application_staff_review
AFTER UPDATE OF status, reviewed_at, reviewed_by_tmid_number, review_note ON applications
WHEN NEW.status IN ('accepted','declined','changes_requested')
  AND OLD.status IN ('submitted','changes_requested')
  AND NEW.reviewed_by_tmid_number IS NOT NULL
  AND NEW.reviewed_at IS NOT NULL
  AND (NEW.status IS NOT OLD.status
    OR NEW.reviewed_at IS NOT OLD.reviewed_at
    OR NEW.reviewed_by_tmid_number IS NOT OLD.reviewed_by_tmid_number
    OR NEW.review_note IS NOT OLD.review_note)
BEGIN
  INSERT INTO ops_audit_events
    (event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at)
  VALUES (lower(hex(randomblob(16))),NEW.league_id,
    'application.review.' || CASE NEW.status WHEN 'accepted' THEN 'accept'
      WHEN 'declined' THEN 'decline' ELSE 'request_changes' END,
    NEW.reviewed_at,NEW.reviewed_by_tmid_number,'activity',
    json_object('applicationId',NEW.application_id,'seasonId',NEW.season_id),
    json_object('previousStatus',OLD.status,'status',NEW.status,
      'reviewerDiscordName',(SELECT p.discord_name FROM player_records p
        WHERE p.league_id=NEW.league_id AND p.tmid_number=NEW.reviewed_by_tmid_number)),NEW.reviewed_at);
END;
