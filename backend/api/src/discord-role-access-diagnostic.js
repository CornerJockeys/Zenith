// Temporary read-only diagnostics for Discord role access failures.
// No credentials or raw Discord responses are logged.
export function createRoleAccessDiagnostic({
  fetchImpl = fetch,
  log = (summary) => console.warn("Discord role access diagnostic " + JSON.stringify(summary)),
  now = Date.now,
} = {}) {
  let nextCheckAt = 0;
  return async function diagnoseRoleAccess({ token, guildId, roleId, expectedBotId }) {
    if (!token || !guildId || !roleId || now() < nextCheckAt) return;
    // Bound diagnostic traffic across all role failures in this Worker isolate.
    nextCheckAt = now() + 15 * 60 * 1000;
    const summary = { guildId, roleId, expectedBotId };
    async function read(path) {
      try {
        const response = await fetchImpl("https://discord.com/api/v10" + path, {
          headers: { Authorization: "Bot " + token },
          signal: AbortSignal.timeout(2500),
        });
        return { status: response.status, body: response.ok ? await response.json() : null };
      } catch {
        return { status: 0, body: null };
      }
    }
    try {
      const [bot, roles] = await Promise.all([
        read("/users/@me"),
        read("/guilds/" + guildId + "/roles"),
      ]);
      summary.botStatus = bot.status;
      summary.botId = bot.body?.id ?? null;
      summary.botMatchesExpected = bot.body?.id ? bot.body.id === expectedBotId : null;
      summary.rolesStatus = roles.status;
      const list = Array.isArray(roles.body) ? roles.body : [];
      const target = list.find((role) => role.id === roleId);
      summary.targetRolePresent = roles.status === 200 ? Boolean(target) : null;
      summary.targetRoleManaged = target?.managed ?? null;
      if (bot.body?.id) {
        const member = await read("/guilds/" + guildId + "/members/" + bot.body.id);
        summary.botMemberStatus = member.status;
        const ids = new Set([guildId, ...(Array.isArray(member.body?.roles) ? member.body.roles : [])]);
        const own = list.filter((role) => ids.has(role.id));
        const permissions = own.reduce((bits, role) => bits | BigInt(role.permissions ?? "0"), 0n);
        summary.botAdministrator = member.status === 200 && roles.status === 200 ? Boolean(permissions & 8n) : null;
        summary.botManageRoles = member.status === 200 && roles.status === 200
          ? Boolean(permissions & (1n << 28n)) : null;
        summary.botHighestRolePosition = own.length ? Math.max(...own.map((r) => r.position)) : null;
      }
      summary.targetRolePosition = target?.position ?? null;
      log(summary);
    } catch {
      // Diagnostics must never change the original role-sync outcome.
    }
  };
}

export const diagnoseRoleAccess = createRoleAccessDiagnostic();
