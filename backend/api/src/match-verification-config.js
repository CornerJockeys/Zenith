// Read-only resolver: produce a match-effective verification snapshot from current D1.
// Historical snapshots must eventually be persisted when match rules are locked.
import { getLeagueSetting } from "./league-config.js";
export async function resolveMatchVerificationSnapshot(db,leagueId,matchId) {
  if(!db)throw new TypeError("database_required");
  const match=await db.prepare("SELECT match_id,season_id,division,home_team_key,away_team_key,stage,round_key,scheduled_start_at,updated_at FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  if(!match)return null;
  const mapRows=await db.prepare(`SELECT lm.map_uid,sm.slot_order,sm.round_key FROM season_maps sm JOIN league_maps lm ON lm.league_id=sm.league_id AND lm.map_id=sm.map_id WHERE sm.league_id=? AND sm.season_id=? AND sm.status='active' AND lm.status='active' AND (sm.round_key=? OR sm.round_key='') ORDER BY CASE WHEN sm.round_key=? THEN 0 ELSE 1 END,sm.slot_order, lm.map_uid`).bind(leagueId,match.season_id,match.round_key,match.round_key).all();
  const ordered=(mapRows.results??[]).map(row=>row.map_uid).filter(Boolean);
  // Membership establishes team association, not eligibility or usage permissions.
  // Include ended members who were rostered at scheduled start to avoid treating
  // post-match roster departures as if the player never belonged to the team.
  const asOf=match.scheduled_start_at??null;
  const rosterRows=await db.prepare(`SELECT rm.tmid_number,rm.franchise_key,rm.role_key,
     rm.status,rm.joined_at,rm.left_at,pr.tm_name,pr.tm_account_id,pr.membership_status
    FROM season_roster_memberships rm
    JOIN player_records pr ON pr.league_id=rm.league_id AND pr.tmid_number=rm.tmid_number
    WHERE rm.league_id=? AND rm.season_id=?
      AND rm.franchise_key IN (?,?)
      AND (? IS NULL OR (rm.joined_at<=? AND (rm.left_at IS NULL OR rm.left_at>?)))
      AND (? IS NOT NULL OR rm.status='active')
    ORDER BY rm.franchise_key,rm.tmid_number`)
    .bind(leagueId,match.season_id,match.home_team_key,match.away_team_key,
      asOf,asOf,asOf,asOf).all();
  const players=(rosterRows.results??[]).map(row=>({
    tmidNumber:Number(row.tmid_number),
    name:String(row.tm_name),
    login:String(row.tm_account_id),
    franchiseKey:String(row.franchise_key),
    division:null,
    eligible:null,
    usageAllowed:null,
    rosterStatus:String(row.status),
    membershipStatus:String(row.membership_status),
  }));
  const enforce=await getLeagueSetting(db,leagueId,"verification.enforce_skill_divisions");
  const divisionEnabled=enforce===true;
  const enforceEligibility=(await getLeagueSetting(db,leagueId,"verification.enforce_eligibility"))===true;
  const enforceUsage=(await getLeagueSetting(db,leagueId,"verification.enforce_usage"))===true;
  const mode=await getLeagueSetting(db,leagueId,"match.format.mode") ?? "Cup";
  const mapCount=await getLeagueSetting(db,leagueId,"match.format.map_count") ?? 5;
  const finalistThreshold=await getLeagueSetting(db,leagueId,"match.cup.finalist_threshold") ?? 120;
  const pointsDistribution=await getLeagueSetting(db,leagueId,"match.cup.points_distribution") ?? "10,6,4,3";
  const finishTimeout=await getLeagueSetting(db,leagueId,"match.cup.finish_timeout") ?? 20;
  const winnersRequired=await getLeagueSetting(db,leagueId,"match.cup.winners_required") ?? 1;
  const snapshot={
    version:null, // Never manufacture a historical configuration version.
    match:{matchId:match.match_id,seasonId:match.season_id,division:match.division,homeTeamKey:match.home_team_key,awayTeamKey:match.away_team_key,stage:match.stage,roundKey:match.round_key},
    rules:{enforceSkillDivisions:divisionEnabled,enforceEligibility,enforceUsage,formatKnown:true,expectedRoomMode:mode,cup:{finalistThreshold,pointsDistribution,finishTimeout,winnersRequired},playerEligibilityKnown:false,usageKnown:false,expectedParticipants:null,mapCount},
    maps:ordered.length?{allowedUids:[...new Set(ordered)]}:{},
    players,
    resolution:{source:"current_d1",historicalSnapshot:false,matchUpdatedAt:match.updated_at,unresolved:["historical_config_version",...(enforceEligibility?["player_eligibility"]:[]),...(enforceUsage?["player_usage"]:[]),"participant_count",...(asOf==null?["match_start_time"]:[]),...(players.length===0?["eligible_roster"]:[])]},
  };
  return snapshot;
}
