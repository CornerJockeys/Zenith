import { FRANCHISE_SYNC_GUILD_ID } from "./discord-platform.js";
import { getPlayerIdentityByTmid } from "./player-identity.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";

function discordToken(env) {
  return String(env?.DISCORD_BOT_TOKEN ?? "").trim();
}

function validRoleId(value) {
  const roleId = String(value ?? "").trim();
  return /^\d{10,25}$/.test(roleId) ? roleId : "";
}

async function discordRequest(env, path, init = {}) {
  const token = discordToken(env);
  if (!token || !FRANCHISE_SYNC_GUILD_ID) {
    return {
      ok: false,
      status: 0,
      body: "",
      json: null,
      configurationError: true,
    };
  }

  const headers = {
    Authorization: `Bot ${token}`,
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...(init.headers ?? {}),
  };

  try {
    const response = await fetch(`${DISCORD_API_BASE}${path}`, {
      ...init,
      headers,
    });
    const body = await response.text();

    let json = null;
    if (body) {
      try {
        json = JSON.parse(body);
      } catch {
        json = null;
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      body,
      json,
      configurationError: false,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: error instanceof Error ? error.message : String(error),
      json: null,
      configurationError: false,
    };
  }
}

async function recordFailure(
  db,
  leagueId,
  {
    entityType,
    entityId,
    title,
    summary,
  },
) {
  const now = Math.floor(Date.now() / 1000);
  const itemId = [
    "franchise-discord-sync",
    entityType,
    entityId,
  ].join(":");

  try {
    await db
      .prepare(
        `INSERT INTO staff_inbox_items (
          item_id, league_id, category, owner_department, minimum_position,
          urgency, status, entity_type, entity_id, title, summary,
          created_at, updated_at
        ) VALUES (?, ?, 'system', 'dev', 'member',
                  'high', 'open', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          status = 'open',
          title = excluded.title,
          summary = excluded.summary,
          resolution_note = NULL,
          resolved_by_tmid_number = NULL,
          resolved_at = NULL,
          updated_at = excluded.updated_at`,
      )
      .bind(
        itemId,
        leagueId,
        entityType,
        entityId,
        String(title).slice(0, 180),
        String(summary).slice(0, 1000),
        now,
        now,
      )
      .run();
  } catch (error) {
    console.error("Could not record franchise Discord sync failure", error);
  }
}

async function clearFailure(db, leagueId, entityType, entityId) {
  const now = Math.floor(Date.now() / 1000);
  try {
    await db
      .prepare(
        `UPDATE staff_inbox_items
         SET status = 'resolved',
             resolution_note = 'Recovered on a later Discord sync.',
             resolved_at = ?,
             updated_at = ?
         WHERE league_id = ?
           AND item_id = ?
           AND status <> 'resolved'`,
      )
      .bind(
        now,
        now,
        leagueId,
        ["franchise-discord-sync", entityType, entityId].join(":"),
      )
      .run();
  } catch {
    // Best-effort cleanup only.
  }
}

async function getFranchise(db, leagueId, franchiseKey) {
  return db
    .prepare(
      `SELECT *
       FROM franchises
       WHERE league_id = ? AND franchise_key = ?`,
    )
    .bind(leagueId, franchiseKey)
    .first();
}

async function listDiscordRoles(env) {
  return discordRequest(
    env,
    `/guilds/${FRANCHISE_SYNC_GUILD_ID}/roles`,
    { method: "GET" },
  );
}

async function saveFranchiseRoleId(
  db,
  leagueId,
  franchiseKey,
  roleId,
) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE franchises
       SET discord_role_id = ?, updated_at = ?
       WHERE league_id = ? AND franchise_key = ?`,
    )
    .bind(roleId, now, leagueId, franchiseKey)
    .run();
}

export async function ensureFranchiseDiscordRole(
  env,
  db,
  leagueId,
  franchiseKey,
) {
  const franchise = await getFranchise(db, leagueId, franchiseKey);
  if (!franchise) {
    return {
      ok: false,
      created: false,
      roleId: "",
      error: "franchise_not_found",
    };
  }

  if (!discordToken(env) || !FRANCHISE_SYNC_GUILD_ID) {
    return {
      ok: false,
      created: false,
      roleId: "",
      skipped: true,
      error: "franchise_discord_sync_not_configured",
    };
  }

  const entityId = String(franchise.franchise_key);
  const displayName = String(franchise.display_name);
  let roleId = validRoleId(franchise.discord_role_id);

  const rolesResult = await listDiscordRoles(env);
  if (!rolesResult.ok) {
    const message =
      `Could not list Discord roles in guild ${FRANCHISE_SYNC_GUILD_ID} ` +
      `(${rolesResult.status}): ${rolesResult.body.slice(0, 400)}`;

    await recordFailure(db, leagueId, {
      entityType: "franchise",
      entityId,
      title: `Discord team role sync failed — ${displayName}`,
      summary: message,
    });

    return {
      ok: false,
      created: false,
      roleId,
      error: message,
    };
  }

  const roles = Array.isArray(rolesResult.json) ? rolesResult.json : [];
  let existing = roleId
    ? roles.find((role) => String(role?.id) === roleId)
    : null;

  if (roleId && !existing) {
    const message =
      `Configured Discord role ${roleId} for "${displayName}" does not exist ` +
      `in guild ${FRANCHISE_SYNC_GUILD_ID}.`;

    await recordFailure(db, leagueId, {
      entityType: "franchise",
      entityId,
      title: `Discord team role mapping invalid — ${displayName}`,
      summary: message,
    });

    return {
      ok: false,
      created: false,
      roleId,
      error: message,
    };
  }

  if (!roleId) {
    existing = roles.find(
      (role) =>
        String(role?.name ?? "").trim().toLowerCase() ===
        displayName.trim().toLowerCase(),
    );

    if (existing?.id) {
      roleId = String(existing.id);
      await saveFranchiseRoleId(
        db,
        leagueId,
        entityId,
        roleId,
      );
    }
  }

  if (existing && roleId) {
    if (String(existing.name ?? "") !== displayName) {
      const rename = await discordRequest(
        env,
        `/guilds/${FRANCHISE_SYNC_GUILD_ID}/roles/${roleId}`,
        {
          method: "PATCH",
          headers: {
            "X-Audit-Log-Reason": "Zenith franchise role sync",
          },
          body: JSON.stringify({ name: displayName }),
        },
      );

      if (!rename.ok) {
        const message =
          `Could not rename Discord role ${roleId} to "${displayName}" ` +
          `(${rename.status}): ${rename.body.slice(0, 400)}`;

        await recordFailure(db, leagueId, {
          entityType: "franchise",
          entityId,
          title: `Discord team role sync failed — ${displayName}`,
          summary: message,
        });

        return {
          ok: false,
          created: false,
          roleId,
          error: message,
        };
      }
    }

    await clearFailure(db, leagueId, "franchise", entityId);
    return {
      ok: true,
      created: false,
      roleId,
    };
  }

  const created = await discordRequest(
    env,
    `/guilds/${FRANCHISE_SYNC_GUILD_ID}/roles`,
    {
      method: "POST",
      headers: {
        "X-Audit-Log-Reason": "Zenith franchise created",
      },
      body: JSON.stringify({
        name: displayName,
        permissions: "0",
        hoist: false,
        mentionable: false,
      }),
    },
  );

  const createdRoleId = validRoleId(created.json?.id);
  if (!created.ok || !createdRoleId) {
    const message =
      `Could not create Discord role for "${displayName}" ` +
      `(${created.status}): ${created.body.slice(0, 400)}`;

    await recordFailure(db, leagueId, {
      entityType: "franchise",
      entityId,
      title: `Discord team role creation failed — ${displayName}`,
      summary: message,
    });

    return {
      ok: false,
      created: false,
      roleId: "",
      error: message,
    };
  }

  await saveFranchiseRoleId(
    db,
    leagueId,
    entityId,
    createdRoleId,
  );
  await clearFailure(db, leagueId, "franchise", entityId);

  return {
    ok: true,
    created: true,
    roleId: createdRoleId,
  };
}

async function activeAffiliations(db, leagueId, tmidNumber) {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `SELECT f.franchise_key, f.display_name, f.short_name,
              f.discord_role_id, 0 AS priority
       FROM season_roster_memberships srm
       INNER JOIN seasons s
         ON s.league_id = srm.league_id
        AND s.season_id = srm.season_id
        AND s.status = 'active'
       INNER JOIN franchises f
         ON f.league_id = srm.league_id
        AND f.franchise_key = srm.franchise_key
       WHERE srm.league_id = ?
         AND srm.tmid_number = ?
         AND srm.status = 'active'

       UNION ALL

       SELECT f.franchise_key, f.display_name, f.short_name,
              f.discord_role_id,
              CASE fsa.position
                WHEN 'gm' THEN 10
                WHEN 'agm' THEN 11
                ELSE 12
              END AS priority
       FROM franchise_staff_assignments fsa
       INNER JOIN franchises f
         ON f.league_id = fsa.league_id
        AND f.franchise_key = fsa.franchise_key
       WHERE fsa.league_id = ?
         AND fsa.tmid_number = ?
         AND fsa.status = 'active'
         AND (fsa.ends_at IS NULL OR fsa.ends_at > ?)

       ORDER BY 5, 1`,
    )
    .bind(
      leagueId,
      tmidNumber,
      leagueId,
      tmidNumber,
      now,
    )
    .all();

  const seen = new Set();
  return (result?.results ?? []).filter((row) => {
    const key = String(row.franchise_key);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function allFranchiseRoles(db, leagueId) {
  const result = await db
    .prepare(
      `SELECT franchise_key, short_name, discord_role_id
       FROM franchises
       WHERE league_id = ?
         AND status = 'active'`,
    )
    .bind(leagueId)
    .all();

  return result?.results ?? [];
}

async function getSyncState(
  db,
  leagueId,
  tmidNumber,
) {
  return db
    .prepare(
      `SELECT *
       FROM franchise_discord_sync_state
       WHERE league_id = ?
         AND guild_id = ?
         AND tmid_number = ?`,
    )
    .bind(
      leagueId,
      FRANCHISE_SYNC_GUILD_ID,
      tmidNumber,
    )
    .first();
}

async function saveSyncState(
  db,
  leagueId,
  tmidNumber,
  {
    franchiseKey,
    baseName,
    baseWasNickname,
    appliedNickname,
  },
) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO franchise_discord_sync_state (
        league_id, guild_id, tmid_number, franchise_key,
        base_name, base_was_nickname, applied_nickname, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(league_id, guild_id, tmid_number) DO UPDATE SET
        franchise_key = excluded.franchise_key,
        base_name = excluded.base_name,
        base_was_nickname = excluded.base_was_nickname,
        applied_nickname = excluded.applied_nickname,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      FRANCHISE_SYNC_GUILD_ID,
      tmidNumber,
      franchiseKey,
      baseName,
      baseWasNickname ? 1 : 0,
      appliedNickname,
      now,
    )
    .run();
}

async function deleteSyncState(db, leagueId, tmidNumber) {
  await db
    .prepare(
      `DELETE FROM franchise_discord_sync_state
       WHERE league_id = ?
         AND guild_id = ?
         AND tmid_number = ?`,
    )
    .bind(
      leagueId,
      FRANCHISE_SYNC_GUILD_ID,
      tmidNumber,
    )
    .run();
}

function stripKnownPrefix(value, franchiseRows) {
  let result = String(value ?? "").trim();
  const prefixes = franchiseRows
    .map((row) => String(row.short_name ?? "").trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((shortName) => `${shortName} | `);

  for (const prefix of prefixes) {
    if (result.startsWith(prefix)) {
      result = result.slice(prefix.length).trim();
      break;
    }
  }

  return result;
}

function nicknameFor(shortName, baseName) {
  const prefix = `${String(shortName).trim()} | `;
  const maxBaseLength = Math.max(1, 32 - prefix.length);
  return `${prefix}${String(baseName).slice(0, maxBaseLength)}`;
}

async function changeNickname(
  env,
  discordUserId,
  nickname,
) {
  return discordRequest(
    env,
    `/guilds/${FRANCHISE_SYNC_GUILD_ID}/members/${discordUserId}`,
    {
      method: "PATCH",
      headers: {
        "X-Audit-Log-Reason": "Zenith franchise nickname sync",
      },
      body: JSON.stringify({ nick: nickname }),
    },
  );
}

async function changeRole(
  env,
  discordUserId,
  roleId,
  add,
) {
  return discordRequest(
    env,
    `/guilds/${FRANCHISE_SYNC_GUILD_ID}/members/${discordUserId}/roles/${roleId}`,
    {
      method: add ? "PUT" : "DELETE",
      headers: {
        "X-Audit-Log-Reason": "Zenith franchise role sync",
      },
    },
  );
}

export async function syncFranchiseDiscordMember(
  env,
  db,
  leagueId,
  tmidNumber,
) {
  const identity = await getPlayerIdentityByTmid(
    db,
    leagueId,
    tmidNumber,
  );

  if (!identity?.discordUserId) {
    return {
      member: false,
      rolesAdded: 0,
      rolesRemoved: 0,
      nicknameChanged: 0,
      failures: 0,
      skipped: true,
    };
  }

  if (!discordToken(env) || !FRANCHISE_SYNC_GUILD_ID) {
    return {
      member: false,
      rolesAdded: 0,
      rolesRemoved: 0,
      nicknameChanged: 0,
      failures: 0,
      skipped: true,
    };
  }

  let affiliations = await activeAffiliations(
    db,
    leagueId,
    tmidNumber,
  );

  let rolesCreated = 0;
  for (const affiliation of affiliations) {
    const ensured = await ensureFranchiseDiscordRole(
      env,
      db,
      leagueId,
      String(affiliation.franchise_key),
    );
    if (ensured.created) rolesCreated += 1;
  }

  affiliations = await activeAffiliations(
    db,
    leagueId,
    tmidNumber,
  );

  const allRoles = await allFranchiseRoles(db, leagueId);
  const desiredRoleIds = new Set(
    affiliations
      .map((row) => validRoleId(row.discord_role_id))
      .filter(Boolean),
  );
  const knownRoleIds = new Set(
    allRoles
      .map((row) => validRoleId(row.discord_role_id))
      .filter(Boolean),
  );

  const memberResult = await discordRequest(
    env,
    `/guilds/${FRANCHISE_SYNC_GUILD_ID}/members/${identity.discordUserId}`,
    { method: "GET" },
  );

  const entityId = `TM${tmidNumber}`;
  if (!memberResult.ok || !memberResult.json) {
    const message =
      `Could not load Discord member ${identity.discordUserId} in guild ` +
      `${FRANCHISE_SYNC_GUILD_ID} (${memberResult.status}): ` +
      memberResult.body.slice(0, 400);

    await recordFailure(db, leagueId, {
      entityType: "player",
      entityId,
      title: `Discord franchise sync failed — ${entityId}`,
      summary: message,
    });

    return {
      member: false,
      rolesCreated,
      rolesAdded: 0,
      rolesRemoved: 0,
      nicknameChanged: 0,
      failures: 1,
      error: message,
    };
  }

  const member = memberResult.json;
  const currentRoleIds = new Set(
    Array.isArray(member.roles)
      ? member.roles.map(String)
      : [],
  );

  let rolesAdded = 0;
  let rolesRemoved = 0;
  let failures = 0;

  for (const roleId of desiredRoleIds) {
    if (currentRoleIds.has(roleId)) continue;
    const result = await changeRole(
      env,
      identity.discordUserId,
      roleId,
      true,
    );
    if (result.ok) {
      rolesAdded += 1;
      currentRoleIds.add(roleId);
    } else {
      failures += 1;
      await recordFailure(db, leagueId, {
        entityType: "player",
        entityId,
        title: `Discord franchise role sync failed — ${entityId}`,
        summary:
          `Could not add role ${roleId} (${result.status}): ` +
          result.body.slice(0, 400),
      });
    }
  }

  for (const roleId of knownRoleIds) {
    if (!currentRoleIds.has(roleId) || desiredRoleIds.has(roleId)) {
      continue;
    }
    const result = await changeRole(
      env,
      identity.discordUserId,
      roleId,
      false,
    );
    if (result.ok) {
      rolesRemoved += 1;
      currentRoleIds.delete(roleId);
    } else {
      failures += 1;
      await recordFailure(db, leagueId, {
        entityType: "player",
        entityId,
        title: `Discord franchise role sync failed — ${entityId}`,
        summary:
          `Could not remove role ${roleId} (${result.status}): ` +
          result.body.slice(0, 400),
      });
    }
  }

  const state = await getSyncState(
    db,
    leagueId,
    tmidNumber,
  );
  const memberNick =
    member.nick == null ? null : String(member.nick);
  const fallbackDisplay =
    String(member.user?.global_name ?? "").trim() ||
    String(member.user?.username ?? "").trim() ||
    String(identity.discordName ?? "").trim() ||
    entityId;

  let nicknameChanged = 0;

  if (affiliations.length === 0) {
    if (
      state &&
      memberNick === String(state.applied_nickname ?? "")
    ) {
      const restoreNick =
        Number(state.base_was_nickname) === 1
          ? String(state.base_name)
          : null;

      if (restoreNick !== memberNick) {
        const result = await changeNickname(
          env,
          identity.discordUserId,
          restoreNick,
        );
        if (result.ok) {
          nicknameChanged += 1;
        } else {
          failures += 1;
          await recordFailure(db, leagueId, {
            entityType: "player",
            entityId,
            title: `Discord nickname restore failed — ${entityId}`,
            summary:
              `Could not restore nickname (${result.status}): ` +
              result.body.slice(0, 400),
          });
        }
      }
    }

    await deleteSyncState(db, leagueId, tmidNumber);

    if (failures === 0) {
      await clearFailure(db, leagueId, "player", entityId);
    }

    return {
      member: true,
      rolesCreated,
      rolesAdded,
      rolesRemoved,
      nicknameChanged,
      failures,
    };
  }

  const primary = affiliations[0];
  const shortName = String(primary.short_name ?? "").trim();

  if (shortName) {
    let baseName;
    let baseWasNickname;

    if (
      state &&
      memberNick === String(state.applied_nickname ?? "")
    ) {
      baseName = String(state.base_name);
      baseWasNickname = Number(state.base_was_nickname) === 1;
    } else {
      const sourceName = memberNick ?? fallbackDisplay;
      baseName =
        stripKnownPrefix(sourceName, allRoles) ||
        fallbackDisplay;
      baseWasNickname = memberNick != null;
    }

    const desiredNickname = nicknameFor(
      shortName,
      baseName,
    );

    let nicknameSynced = memberNick === desiredNickname;

    if (!nicknameSynced) {
      const result = await changeNickname(
        env,
        identity.discordUserId,
        desiredNickname,
      );

      if (result.ok) {
        nicknameChanged += 1;
        nicknameSynced = true;
      } else {
        failures += 1;
        await recordFailure(db, leagueId, {
          entityType: "player",
          entityId,
          title: `Discord franchise nickname sync failed — ${entityId}`,
          summary:
            `Could not set nickname to "${desiredNickname}" ` +
            `(${result.status}): ${result.body.slice(0, 400)}`,
        });
      }
    }

    if (nicknameSynced) {
      await saveSyncState(
        db,
        leagueId,
        tmidNumber,
        {
          franchiseKey: String(primary.franchise_key),
          baseName,
          baseWasNickname,
          appliedNickname: desiredNickname,
        },
      );
    }
  }

  if (failures === 0) {
    await clearFailure(db, leagueId, "player", entityId);
  }

  return {
    member: true,
    rolesCreated,
    rolesAdded,
    rolesRemoved,
    nicknameChanged,
    failures,
    nicknameSkipped: !shortName,
  };
}

async function targetTmidsForFranchise(
  db,
  leagueId,
  franchiseKey = null,
) {
  const now = Math.floor(Date.now() / 1000);
  const activeSeason = await db
    .prepare(
      `SELECT season_id
       FROM seasons
       WHERE league_id = ? AND status = 'active'
       LIMIT 1`,
    )
    .bind(leagueId)
    .first();

  const result = new Set();

  if (activeSeason?.season_id) {
    const rosterSql = franchiseKey
      ? `SELECT tmid_number
         FROM season_roster_memberships
         WHERE league_id = ?
           AND season_id = ?
           AND status = 'active'
           AND franchise_key = ?`
      : `SELECT tmid_number
         FROM season_roster_memberships
         WHERE league_id = ?
           AND season_id = ?
           AND status = 'active'`;

    const rosterValues = franchiseKey
      ? [leagueId, String(activeSeason.season_id), franchiseKey]
      : [leagueId, String(activeSeason.season_id)];

    const rosterResult = await db
      .prepare(rosterSql)
      .bind(...rosterValues)
      .all();

    for (const row of rosterResult?.results ?? []) {
      const tmidNumber = Number(row.tmid_number);
      if (Number.isSafeInteger(tmidNumber) && tmidNumber >= 1) {
        result.add(tmidNumber);
      }
    }
  }

  const staffSql = franchiseKey
    ? `SELECT tmid_number
       FROM franchise_staff_assignments
       WHERE league_id = ?
         AND status = 'active'
         AND (ends_at IS NULL OR ends_at > ?)
         AND franchise_key = ?`
    : `SELECT tmid_number
       FROM franchise_staff_assignments
       WHERE league_id = ?
         AND status = 'active'
         AND (ends_at IS NULL OR ends_at > ?)`;

  const staffValues = franchiseKey
    ? [leagueId, now, franchiseKey]
    : [leagueId, now];

  const staffResult = await db
    .prepare(staffSql)
    .bind(...staffValues)
    .all();

  for (const row of staffResult?.results ?? []) {
    const tmidNumber = Number(row.tmid_number);
    if (Number.isSafeInteger(tmidNumber) && tmidNumber >= 1) {
      result.add(tmidNumber);
    }
  }

  const stateSql = franchiseKey
    ? `SELECT tmid_number
       FROM franchise_discord_sync_state
       WHERE league_id = ?
         AND guild_id = ?
         AND franchise_key = ?`
    : `SELECT tmid_number
       FROM franchise_discord_sync_state
       WHERE league_id = ?
         AND guild_id = ?`;

  const stateValues = franchiseKey
    ? [leagueId, FRANCHISE_SYNC_GUILD_ID, franchiseKey]
    : [leagueId, FRANCHISE_SYNC_GUILD_ID];

  const stateResult = await db
    .prepare(stateSql)
    .bind(...stateValues)
    .all();

  for (const row of stateResult?.results ?? []) {
    const tmidNumber = Number(row.tmid_number);
    if (Number.isSafeInteger(tmidNumber) && tmidNumber >= 1) {
      result.add(tmidNumber);
    }
  }

  return [...result];
}

export async function removeFranchiseDiscordRoleFromMembers(
  env,
  db,
  leagueId,
  franchiseKey,
  roleId,
) {
  const normalizedRoleId = validRoleId(roleId);
  if (!normalizedRoleId) {
    return { members: 0, rolesRemoved: 0, failures: 0 };
  }

  const tmids = await targetTmidsForFranchise(
    db,
    leagueId,
    franchiseKey,
  );

  let rolesRemoved = 0;
  let failures = 0;

  for (const tmidNumber of tmids) {
    const identity = await getPlayerIdentityByTmid(
      db,
      leagueId,
      tmidNumber,
    );
    if (!identity?.discordUserId) continue;

    const result = await changeRole(
      env,
      identity.discordUserId,
      normalizedRoleId,
      false,
    );

    if (result.ok || result.status === 404) {
      rolesRemoved += 1;
      continue;
    }

    failures += 1;
    await recordFailure(db, leagueId, {
      entityType: "player",
      entityId: `TM${tmidNumber}`,
      title: `Discord franchise role migration failed — TM${tmidNumber}`,
      summary:
        `Could not remove old franchise role ${normalizedRoleId} ` +
        `(${result.status}): ${result.body.slice(0, 400)}`,
    });
  }

  return {
    members: tmids.length,
    rolesRemoved,
    failures,
  };
}

export async function reconcileFranchiseDiscord(
  env,
  db,
  leagueId,
  franchiseKey = null,
) {
  const franchises = franchiseKey
    ? [await getFranchise(db, leagueId, franchiseKey)].filter(Boolean)
    : (
        await db
          .prepare(
            `SELECT *
             FROM franchises
             WHERE league_id = ?
               AND status = 'active'
             ORDER BY display_name, franchise_key`,
          )
          .bind(leagueId)
          .all()
      )?.results ?? [];

  let rolesCreated = 0;
  let roleFailures = 0;

  for (const franchise of franchises) {
    const result = await ensureFranchiseDiscordRole(
      env,
      db,
      leagueId,
      String(franchise.franchise_key),
    );
    if (result.created) rolesCreated += 1;
    if (!result.ok && !result.skipped) roleFailures += 1;
  }

  const tmids = await targetTmidsForFranchise(
    db,
    leagueId,
    franchiseKey,
  );

  let rolesAdded = 0;
  let rolesRemoved = 0;
  let nicknamesChanged = 0;
  let failures = roleFailures;

  for (const tmidNumber of tmids) {
    const result = await syncFranchiseDiscordMember(
      env,
      db,
      leagueId,
      tmidNumber,
    );
    rolesCreated += Number(result.rolesCreated ?? 0);
    rolesAdded += Number(result.rolesAdded ?? 0);
    rolesRemoved += Number(result.rolesRemoved ?? 0);
    nicknamesChanged += Number(result.nicknameChanged ?? 0);
    failures += Number(result.failures ?? 0);
  }

  return {
    franchises: franchises.length,
    members: tmids.length,
    rolesCreated,
    rolesAdded,
    rolesRemoved,
    nicknamesChanged,
    failures,
    guildId: FRANCHISE_SYNC_GUILD_ID,
  };
}
