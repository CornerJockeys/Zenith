const POSITION_RANK = Object.freeze({
  member: 1,
  lead: 2,
  head: 3,
});

function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function positionRank(position) {
  return POSITION_RANK[normalize(position)] ?? 0;
}

export function meetsMinimumPosition(position, minimumPosition) {
  return positionRank(position) >= positionRank(minimumPosition);
}

export async function getActiveStaffAssignments(
  db,
  leagueId,
  discordUserId,
  now = Math.floor(Date.now() / 1000),
) {
  const result = await db
    .prepare(
      `SELECT sa.assignment_id, sa.tmid_number, sa.department, sa.position,
              sa.is_2ic, sa.scope_type, sa.scope_key, sa.is_temporary,
              sa.starts_at, sa.ends_at
       FROM staff_assignments sa
       INNER JOIN player_records p
         ON p.league_id = sa.league_id
        AND p.tmid_number = sa.tmid_number
       WHERE sa.league_id = ?
         AND p.discord_user_id = ?
         AND sa.status = 'active'
         AND sa.starts_at <= ?
         AND (sa.ends_at IS NULL OR sa.ends_at > ?)
       ORDER BY sa.department, sa.position, sa.starts_at`,
    )
    .bind(leagueId, discordUserId, now, now)
    .all();

  return (result?.results ?? []).map((row) => ({
    assignmentId: String(row.assignment_id),
    tmidNumber: Number(row.tmid_number),
    department: String(row.department),
    position: String(row.position),
    is2ic: Number(row.is_2ic) === 1,
    scopeType: String(row.scope_type),
    scopeKey: row.scope_key == null ? null : String(row.scope_key),
    temporary: Number(row.is_temporary) === 1,
    startsAt: Number(row.starts_at),
    endsAt: row.ends_at == null ? null : Number(row.ends_at),
  }));
}

export async function hasLeagueAdminAuthority(db, leagueId, discordUserId) {
  const row = await db
    .prepare(
      `SELECT la.tmid_number
       FROM league_admins la
       INNER JOIN player_records p
         ON p.league_id = la.league_id
        AND p.tmid_number = la.tmid_number
       WHERE la.league_id = ?
         AND p.discord_user_id = ?
         AND la.status = 'active'
       LIMIT 1`,
    )
    .bind(leagueId, discordUserId)
    .first();

  return Boolean(row?.tmid_number);
}

export function canAccessDepartmentItem(
  assignments,
  department,
  minimumPosition = "member",
  isAdmin = false,
) {
  if (isAdmin) return true;

  const target = normalize(department);
  return assignments.some(
    (assignment) =>
      normalize(assignment.department) === target &&
      meetsMinimumPosition(assignment.position, minimumPosition),
  );
}

export function visibleDepartments(assignments, isAdmin = false) {
  if (isAdmin) return null;

  return [
    ...new Set(
      assignments
        .map((assignment) => normalize(assignment.department))
        .filter(Boolean),
    ),
  ];
}
