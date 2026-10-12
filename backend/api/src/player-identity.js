export function formatTmid(tmidNumber) {
  const number = Number(tmidNumber);
  return Number.isSafeInteger(number) && number >= 1 ? `TM${number}` : null;
}

export function parseTmid(value) {
  const match = String(value ?? "").trim().toUpperCase().match(/^TM([1-9]\d*)$/);
  return match ? Number(match[1]) : null;
}

export async function getPlayerIdentityByDiscord(db, leagueId, discordUserId) {
  const row = await db
    .prepare(
      `SELECT league_id, tmid_number, discord_user_id, discord_name,
              tm_name, tm_account_id, tmio_url, membership_status,
              created_at, updated_at
       FROM player_records
       WHERE league_id = ? AND discord_user_id = ?`,
    )
    .bind(leagueId, discordUserId)
    .first();

  return row ? normalizeIdentity(row) : null;
}

export async function getPlayerIdentityByTmid(db, leagueId, tmidNumber) {
  const row = await db
    .prepare(
      `SELECT league_id, tmid_number, discord_user_id, discord_name,
              tm_name, tm_account_id, tmio_url, membership_status,
              created_at, updated_at
       FROM player_records
       WHERE league_id = ? AND tmid_number = ?`,
    )
    .bind(leagueId, tmidNumber)
    .first();

  return row ? normalizeIdentity(row) : null;
}

export async function getPlayerIdentityByAccount(db, leagueId, accountId) {
  const row = await db
    .prepare(
      `SELECT league_id, tmid_number, discord_user_id, discord_name,
              tm_name, tm_account_id, tmio_url, membership_status,
              created_at, updated_at
       FROM player_records
       WHERE league_id = ? AND tm_account_id = ?`,
    )
    .bind(leagueId, accountId)
    .first();

  return row ? normalizeIdentity(row) : null;
}

export async function requireTmidForDiscord(db, leagueId, discordUserId) {
  const identity = await getPlayerIdentityByDiscord(db, leagueId, discordUserId);
  if (!identity) {
    return {
      ok: false,
      error: "zenith_identity_required",
      identity: null,
      tmidNumber: null,
    };
  }

  return {
    ok: true,
    identity,
    tmidNumber: identity.tmidNumber,
  };
}

function normalizeIdentity(row) {
  const tmidNumber = Number(row.tmid_number);
  return {
    leagueId: String(row.league_id),
    tmid: formatTmid(tmidNumber),
    tmidNumber,
    discordUserId: String(row.discord_user_id),
    discordName: String(row.discord_name),
    tmName: String(row.tm_name),
    tmAccountId: String(row.tm_account_id),
    tmioUrl: String(row.tmio_url),
    membershipStatus: String(row.membership_status ?? "active"),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
