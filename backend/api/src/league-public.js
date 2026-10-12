function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function getActiveSeason(db, leagueId) {
  return db
    .prepare(
      `SELECT season_id, name, status, starts_at, ends_at
       FROM seasons
       WHERE league_id = ? AND status = 'active'
       LIMIT 1`,
    )
    .bind(leagueId)
    .first();
}

export async function getLeagueOverview(db, leagueId) {
  const season = await getActiveSeason(db, leagueId);

  const franchisesResult = await db
    .prepare(
      `SELECT franchise_key, display_name, short_name
       FROM franchises
       WHERE league_id = ?
         AND status = 'active'
       ORDER BY display_name, franchise_key`,
    )
    .bind(leagueId)
    .all();

  const franchises = (franchisesResult?.results ?? []).map((row) => ({
    franchiseKey: String(row.franchise_key),
    displayName: String(row.display_name),
    shortName: String(row.short_name ?? ""),
  }));

  if (!season) {
    return jsonNoStore({
      activeSeason: null,
      franchises: franchises.map((franchise) => ({
        ...franchise,
        roster: [],
        staff: [],
      })),
      matches: [],
    });
  }

  const [rosterResult, staffResult, matchesResult] = await Promise.all([
    db
      .prepare(
        `SELECT srm.franchise_key, srm.tmid_number, srm.role_key,
                p.tm_name
         FROM season_roster_memberships srm
         INNER JOIN player_records p
           ON p.league_id = srm.league_id
          AND p.tmid_number = srm.tmid_number
         WHERE srm.league_id = ?
           AND srm.season_id = ?
           AND srm.status = 'active'
           AND p.membership_status = 'active'
         ORDER BY srm.franchise_key, srm.joined_at, srm.tmid_number`,
      )
      .bind(leagueId, season.season_id)
      .all(),
    db
      .prepare(
        `SELECT fsa.franchise_key, fsa.tmid_number, fsa.position,
                fsa.is_temporary, p.tm_name
         FROM franchise_staff_assignments fsa
         INNER JOIN player_records p
           ON p.league_id = fsa.league_id
          AND p.tmid_number = fsa.tmid_number
         WHERE fsa.league_id = ?
           AND fsa.status = 'active'
           AND (fsa.ends_at IS NULL OR fsa.ends_at > ?)
         ORDER BY fsa.franchise_key, fsa.position, fsa.starts_at`,
      )
      .bind(leagueId, Math.floor(Date.now() / 1000))
      .all(),
    db
      .prepare(
        `SELECT m.match_id, m.stage, m.round_key, m.division,
                m.home_team_key, m.away_team_key, m.status,
                m.scheduled_start_at,
                home.display_name AS home_name,
                away.display_name AS away_name
         FROM matches m
         INNER JOIN franchises home
           ON home.league_id = m.league_id
          AND home.franchise_key = m.home_team_key
         INNER JOIN franchises away
           ON away.league_id = m.league_id
          AND away.franchise_key = m.away_team_key
         WHERE m.league_id = ?
           AND m.season_id = ?
           AND m.status <> 'cancelled'
         ORDER BY m.round_key, m.scheduled_start_at, m.match_id`,
      )
      .bind(leagueId, season.season_id)
      .all(),
  ]);

  const rosterByFranchise = new Map();
  for (const row of rosterResult?.results ?? []) {
    const key = String(row.franchise_key);
    const list = rosterByFranchise.get(key) ?? [];
    list.push({
      tmid: `TM${Number(row.tmid_number)}`,
      tmidNumber: Number(row.tmid_number),
      tmName: String(row.tm_name),
      roleKey: String(row.role_key),
    });
    rosterByFranchise.set(key, list);
  }

  const staffByFranchise = new Map();
  for (const row of staffResult?.results ?? []) {
    const key = String(row.franchise_key);
    const list = staffByFranchise.get(key) ?? [];
    list.push({
      tmid: `TM${Number(row.tmid_number)}`,
      tmidNumber: Number(row.tmid_number),
      tmName: String(row.tm_name),
      position: String(row.position),
      temporary: Number(row.is_temporary) === 1,
    });
    staffByFranchise.set(key, list);
  }

  return jsonNoStore({
    activeSeason: {
      seasonId: String(season.season_id),
      name: String(season.name),
      status: String(season.status),
      startsAt: season.starts_at == null ? null : Number(season.starts_at),
      endsAt: season.ends_at == null ? null : Number(season.ends_at),
    },
    franchises: franchises.map((franchise) => ({
      ...franchise,
      roster: rosterByFranchise.get(franchise.franchiseKey) ?? [],
      staff: staffByFranchise.get(franchise.franchiseKey) ?? [],
    })),
    matches: (matchesResult?.results ?? []).map((row) => ({
      matchId: String(row.match_id),
      stage: String(row.stage),
      roundKey: String(row.round_key),
      division: row.division == null ? null : String(row.division),
      homeTeamKey: String(row.home_team_key),
      homeName: String(row.home_name),
      awayTeamKey: String(row.away_team_key),
      awayName: String(row.away_name),
      status: String(row.status),
      scheduledStartAt:
        row.scheduled_start_at == null
          ? null
          : Number(row.scheduled_start_at),
    })),
  });
}
