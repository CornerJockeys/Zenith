import assert from "node:assert/strict";
import { createRoleAccessDiagnostic } from "../backend/api/src/discord-role-access-diagnostic.js";

const calls = [], logs = [];
let clock = 1000;
const diagnostic = createRoleAccessDiagnostic({
  now: () => clock,
  log: (summary) => logs.push(summary),
  fetchImpl: async (url, options) => {
    calls.push(url);
    assert.equal(options.headers.Authorization, "Bot test-secret");
    const body = url.endsWith("/users/@me") ? { id: "bot" }
      : url.endsWith("/roles") ? [
        { id: "guild", position: 0, permissions: "0" },
        { id: "role", position: 1, permissions: "0", managed: true },
        { id: "botrole", position: 5, permissions: "268435464" },
      ] : { roles: ["botrole"] };
    return { ok: true, status: 200, json: async () => body };
  },
});
const input = { token: "test-secret", guildId: "guild", roleId: "role", expectedBotId: "bot" };
const first = await diagnostic(input);
assert.equal(first.botMatchesExpected, true);
assert.equal(calls.length, 3);
assert.equal(logs[0].botMatchesExpected, true);
assert.equal(logs[0].targetRoleManaged, true);
assert.equal(logs[0].botAdministrator, true);
assert.equal(logs[0].botManageRoles, true);
assert.equal(logs[0].botHighestRolePosition, 5);
assert.ok(!JSON.stringify(logs).includes(input.token));
assert.deepEqual(await diagnostic(input), first);
assert.equal(await diagnostic({ ...input, roleId: "other" }), null);
assert.equal(calls.length, 3);
clock += 15 * 60 * 1000;
await diagnostic(input);
assert.equal(calls.length, 6);
const failures = [];
const unavailable = createRoleAccessDiagnostic({
  log: (summary) => failures.push(summary),
  fetchImpl: async () => { throw Error("network"); },
});
await unavailable(input);
assert.equal(failures[0].botStatus, 0);
assert.equal(failures[0].targetRolePresent, null);
console.log("Discord role access diagnostic tests passed");
