import {
  getActiveStaffAssignments,
  hasLeagueAdminAuthority,
  meetsMinimumPosition,
} from "./staff-access.js";
import { getPlayerIdentityByDiscord } from "./player-identity.js";

function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}

export async function getActiveFranchiseAssignments(
  db,
  leagueId,
  discordUserId,
  now = Math.floor(Date.now() / 1000),
) {
  const result = await db
    .prepare(
      `SELECT fsa.*
       FROM franchise_staff_assignments fsa
       INNER JOIN player_records p
         ON p.league_id = fsa.league_id
        AND p.tmid_number = fsa.tmid_number
       WHERE fsa.league_id = ?
         AND p.discord_user_id = ?
         AND fsa.status = 'active'
         AND fsa.starts_at <= ?
         AND (fsa.ends_at IS NULL OR fsa.ends_at > ?)
       ORDER BY fsa.franchise_key, fsa.position`,
    )
    .bind(leagueId, discordUserId, now, now)
    .all();

  return (result?.results ?? []).map((row) => ({
    assignmentId: String(row.assignment_id),
    tmidNumber: Number(row.tmid_number),
    franchiseKey: String(row.franchise_key),
    position: String(row.position),
    captainSeasonId: row.captain_season_id == null ? null : String(row.captain_season_id),
    captainDivision: row.captain_division == null ? null : String(row.captain_division),
    temporary: Number(row.is_temporary) === 1,
    startsAt: Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
  }));
}

// Narrow self-only projection for league Activity navigation. Expiry and
// actor ownership are checked by getActiveFranchiseAssignments before projection.
export function projectDashboardAssignments(assignments){
  return assignments.filter(a=>["gm","agm","captain"].includes(a.position))
    .map(a=>({franchiseKey:a.franchiseKey,position:a.position,temporary:a.temporary,endsAt:a.endsAt,
      ...(a.position==="captain"?{captainSeasonId:a.captainSeasonId??null,captainDivision:a.captainDivision??null}:{})}));
}

export async function getSchedulingAccess(db, leagueId, discordUserId) {
  const [identity, franchiseAssignments, staffAssignments, isAdmin] = await Promise.all([
    getPlayerIdentityByDiscord(db, leagueId, discordUserId),
    getActiveFranchiseAssignments(db, leagueId, discordUserId),
    getActiveStaffAssignments(db, leagueId, discordUserId),
    hasLeagueAdminAuthority(db, leagueId, discordUserId),
  ]);

  const opsAssignments = staffAssignments.filter(
    (assignment) => normalize(assignment.department) === "ops" ||
      normalize(assignment.department) === "operations",
  );

  return {
    actorTmidNumber: identity?.tmidNumber ?? null,
    franchiseAssignments,
    staffAssignments,
    isAdmin,
    ops: opsAssignments.length > 0,
    opsLeadPlus: opsAssignments.some((assignment) =>
      meetsMinimumPosition(assignment.position, "lead"),
    ),
  };
}

// Competitive authority is scoped independently of cosmetic Discord roles.
export function assignmentCoversScope(assignment, franchiseKey, seasonId, division) {
  if (!assignment || !franchiseKey || assignment.franchiseKey !== franchiseKey) return false;
  if (assignment.position === "gm" || assignment.position === "agm") return true;
  return assignment.position === "captain" && typeof seasonId === "string" && !!seasonId &&
    typeof division === "string" && !!division &&
    assignment.captainSeasonId === seasonId && assignment.captainDivision === division;
}

// Team authorization only; league admin/Ops intervention stays a distinct
// authority path. AGM and legacy captains without explicit scope cannot vote.
export function canActForFranchise(access, franchiseKey, match) {
  const target = normalize(franchiseKey);
  if(!target)return false;
  return (access.franchiseAssignments??[]).some(assignment=>{
    if(normalize(assignment.franchiseKey)!==target)return false;
    if(assignment.position==="gm")return true;
    return assignment.position==="captain" &&
      typeof match?.season_id==="string" && typeof match?.division==="string" && !!match.division &&
      assignment.captainSeasonId===match.season_id && assignment.captainDivision===match.division;
  });
}

export function actingFranchisesForMatch(access, match) {
  const teams = [String(match.home_team_key), String(match.away_team_key)];
  return teams.filter((team) => canActForFranchise(access, team, match));
}

export function canProposeMatchTime(access, match) {
  return access.isAdmin || access.ops || actingFranchisesForMatch(access, match).length > 0;
}

export function canForceMatchTime(access) {
  return access.isAdmin || access.opsLeadPlus;
}
