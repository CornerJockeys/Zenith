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
      `SELECT fsa.assignment_id, fsa.tmid_number, fsa.franchise_key, fsa.position,
              fsa.is_temporary, fsa.starts_at, fsa.ends_at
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
    temporary: Number(row.is_temporary) === 1,
    startsAt: Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
  }));
}

// Narrow self-only projection for league Activity navigation. Expiry and
// actor ownership are checked by getActiveFranchiseAssignments before projection.
export function projectDashboardAssignments(assignments){
  return assignments.filter(a=>["gm","agm","captain"].includes(a.position))
    .map(a=>({franchiseKey:a.franchiseKey,position:a.position,temporary:a.temporary,endsAt:a.endsAt}));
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

export function canActForFranchise(access, franchiseKey) {
  if (access.isAdmin) return true;
  const target = normalize(franchiseKey);
  return access.franchiseAssignments.some(
    (assignment) => normalize(assignment.franchiseKey) === target,
  );
}

export function actingFranchisesForMatch(access, match) {
  const teams = [String(match.home_team_key), String(match.away_team_key)];
  return teams.filter((team) => canActForFranchise(access, team));
}

export function canProposeMatchTime(access, match) {
  return access.isAdmin || access.ops || actingFranchisesForMatch(access, match).length > 0;
}

export function canForceMatchTime(access) {
  return access.isAdmin || access.opsLeadPlus;
}
