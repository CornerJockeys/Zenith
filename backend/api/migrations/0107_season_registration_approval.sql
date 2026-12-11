-- The approval transition owns identity allocation and season registration.
-- SQLite/D1 executes these changes atomically with the originating UPDATE.
CREATE TRIGGER season_registration_approval
AFTER UPDATE OF status ON applications
WHEN NEW.season_id IS NOT NULL AND NEW.status = 'accepted' AND OLD.status <> 'accepted'
BEGIN
  SELECT RAISE(ABORT, 'registration_not_submitted')
  WHERE OLD.status <> 'submitted' OR NEW.age_years IS NULL OR NEW.age_years < 16
    OR NEW.tm_account_id IS NULL OR NEW.tm_name IS NULL OR NEW.tmio_link IS NULL
    OR NEW.reviewed_by_tmid_number IS NULL OR NEW.reviewed_at IS NULL;
  SELECT RAISE(ABORT, 'registration_season_unavailable')
  WHERE NOT EXISTS (SELECT 1 FROM seasons WHERE league_id = NEW.league_id
    AND season_id = NEW.season_id AND status IN ('active','registration','planned'));
  SELECT RAISE(ABORT, 'application_identity_conflict')
  WHERE EXISTS (SELECT 1 FROM player_records p WHERE p.league_id = NEW.league_id
    AND ((p.discord_user_id = NEW.discord_user_id AND lower(p.tm_account_id) <> lower(NEW.tm_account_id))
      OR (lower(p.tm_account_id) = lower(NEW.tm_account_id) AND p.discord_user_id <> NEW.discord_user_id)));
  SELECT RAISE(ABORT, 'registration_membership_banned')
  WHERE EXISTS (SELECT 1 FROM player_records p WHERE p.league_id = NEW.league_id
    AND p.discord_user_id = NEW.discord_user_id AND p.membership_status = 'banned');

  INSERT INTO player_tmid_sequences (league_id, next_tmid_number)
  SELECT NEW.league_id, COALESCE(MAX(tmid_number),0)+1 FROM player_records WHERE league_id = NEW.league_id
  ON CONFLICT(league_id) DO NOTHING;

  INSERT INTO player_records (league_id, tmid_number, discord_user_id, discord_name,
    tm_name, tmio_url, tm_account_id, created_by_discord_user_id, membership_status, created_at, updated_at)
  SELECT NEW.league_id, MAX(q.next_tmid_number, COALESCE((SELECT MAX(tmid_number)+1 FROM player_records
      WHERE league_id = NEW.league_id),1)), NEW.discord_user_id,
    COALESCE(NULLIF(trim(NEW.discord_name),''),NEW.tm_name), NEW.tm_name, NEW.tmio_link,
    lower(NEW.tm_account_id), reviewer.discord_user_id, 'active', NEW.reviewed_at, NEW.reviewed_at
  FROM player_tmid_sequences q JOIN player_records reviewer
    ON reviewer.league_id = NEW.league_id AND reviewer.tmid_number = NEW.reviewed_by_tmid_number
  WHERE q.league_id = NEW.league_id AND NOT EXISTS (
    SELECT 1 FROM player_records WHERE league_id = NEW.league_id AND discord_user_id = NEW.discord_user_id);

  UPDATE player_tmid_sequences SET next_tmid_number = MAX(next_tmid_number,
    (SELECT tmid_number+1 FROM player_records WHERE league_id = NEW.league_id AND discord_user_id = NEW.discord_user_id))
  WHERE league_id = NEW.league_id;
  UPDATE player_records SET membership_status = 'active', updated_at = MAX(updated_at,NEW.reviewed_at)
  WHERE league_id = NEW.league_id AND discord_user_id = NEW.discord_user_id;
  UPDATE applications SET accepted_tmid_number = (SELECT tmid_number FROM player_records
    WHERE league_id = NEW.league_id AND discord_user_id = NEW.discord_user_id)
  WHERE application_id = NEW.application_id;
  INSERT INTO season_registrations (league_id,season_id,tmid_number,status,registered_at,withdrawn_at,updated_at)
  SELECT NEW.league_id,NEW.season_id,tmid_number,'active',NEW.reviewed_at,NULL,NEW.reviewed_at
  FROM player_records WHERE league_id = NEW.league_id AND discord_user_id = NEW.discord_user_id
  ON CONFLICT(league_id,season_id,tmid_number) DO UPDATE SET
    status='active', registered_at=CASE WHEN season_registrations.status='active' THEN season_registrations.registered_at ELSE excluded.registered_at END,
    withdrawn_at=NULL, updated_at=MAX(season_registrations.updated_at,excluded.updated_at);
END;
