// Read-only resolver: produce a match-effective verification snapshot from current D1.
// Historical snapshots must eventually be persisted when match rules are locked.
import { getLeagueSetting } from "./league-config.js";
export async function resolveMatchVerificationSnapshot(db,leagueId,matchId) {
  if(!db)throw new TypeError("database_required");
  const match=await db.prepare("SELECT match_id,season_id,division,home_team_key,away_team_key,stage,round_key,scheduled_start_at,updated_at FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  if(!match)return null;
  const mapRows=await db.prepare(`SELECT lm.map_uid,sm.slot_order,sm.round_key FROM season_maps sm JOIN league_maps lm ON lm.league_id=sm.league_id AND lm.map_id=sm.map_id WHERE sm.league_id=? AND sm.season_id=? AND sm.status='active' AND lm.status='active' AND (sm.round_key=? OR sm.round_key='') ORDER BY CASE WHEN sm.round_key=? THEN 0 ELSE 1 END,sm.slot_order, lm.map_uid`).bind(leagueId,match.season_id,match.round_key,match.round_key).all();
  const ordered=(mapRows.results??[]).map(row=>row.map_uid).filter(Boolean);
  const enforce=await getLeagueSetting(db,leagueId,"verification.enforce_skill_divisions");
  const divisionEnabled=enforce===true;
  const snapshot={
    version:null, // Never manufacture a historical configuration version.
    match:{matchId:match.match_id,seasonId:match.season_id,division:match.division,homeTeamKey:match.home_team_key,awayTeamKey:match.away_team_key,stage:match.stage,roundKey:match.round_key},
    rules:{enforceSkillDivisions:divisionEnabled,formatKnown:false,playerEligibilityKnown:false,usageKnown:false,expectedParticipants:null},
    maps:ordered.length?{orderedUids:ordered,allowedUids:[...new Set(ordered)]}:{},
    players:null,
    resolution:{source:"current_d1",historicalSnapshot:false,matchUpdatedAt:match.updated_at,unresolved:["historical_config_version","eligible_roster","player_usage","event_format"]},
  };
  return snapshot;
}
