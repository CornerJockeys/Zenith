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
      `SELECT assignment_id, department, position, is_2ic, scope_type, scope_key,
              is_temporary, starts_at, ends_at
       FROM staff_assignments
       WHERE league_id = ?
         AND discord_user_id = ?
         AND status = 'active'
         AND starts_at <= ?
         AND (ends_at IS NULL OR ends_at > ?)
       ORDER BY department, position, starts_at`,
    )
    .bind(leagueId, discordUserId, now, now)
    .all();

  return (result?.results ?? []).map((row) => ({
    assignmentId: String(row.assignment_id),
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
      `SELECT 1 AS authorized
       FROM league_admins
       WHERE league_id = ?
         AND discord_user_id = ?
         AND status = 'active'
       LIMIT 1`,
    )
    .bind(leagueId, discordUserId)
    .first();

  return Boolean(row?.authorized);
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
