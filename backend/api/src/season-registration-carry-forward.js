// Copy active registrations from the immediately preceding season.
// Existing target registrations, including withdrawals, are never overwritten.
export function carrySeasonRegistrations(db, leagueId, targetSeasonId, now) {
  return db.prepare(`WITH previous AS (
    SELECT s.season_id FROM seasons s JOIN seasons target
      ON target.league_id=s.league_id AND target.season_id=?
    WHERE s.league_id=? AND s.season_id<>target.season_id
      AND target.status IN ('planned','registration','active')
      AND s.status IN ('active','closed','archived') AND s.created_at<=target.created_at
    ORDER BY s.created_at DESC,s.season_id DESC LIMIT 1
  )
  INSERT INTO season_registrations
    (league_id,season_id,tmid_number,status,registered_at,withdrawn_at,updated_at)
  SELECT r.league_id,?,r.tmid_number,'active',?,NULL,?
  FROM season_registrations r JOIN previous s ON s.season_id=r.season_id
  JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number
  WHERE r.league_id=? AND r.status='active' AND p.membership_status='active'
  ON CONFLICT(league_id,season_id,tmid_number) DO NOTHING`)
    .bind(targetSeasonId,leagueId,targetSeasonId,now,now,leagueId);
}
