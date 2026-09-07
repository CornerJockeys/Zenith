import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(repoRoot, 'backend', 'api');
const activeLeague = JSON.parse(
  await fs.readFile(path.join(repoRoot, 'backend', 'data', 'active-league.json'), 'utf8'),
);
const leagueId = String(activeLeague.leagueId ?? '').trim();
if (!leagueId) throw new Error('backend/data/active-league.json does not define leagueId');

const dataDir = path.join(repoRoot, 'backend', 'data', 'leagues', leagueId);
const playersSnapshot = JSON.parse(await fs.readFile(path.join(dataDir, 'players.json'), 'utf8'));
const mapsSnapshot = JSON.parse(await fs.readFile(path.join(dataDir, 'maps.json'), 'utf8'));
const mapRecordsSnapshot = JSON.parse(await fs.readFile(path.join(dataDir, 'map-records.json'), 'utf8'));

const players = Object.values(playersSnapshot.players ?? {});
const samplePlayer = players.find(
  (player) =>
    player?.accountId && player?.discordId && player?.tmid && (player?.leagueName || player?.mleName),
);
if (!samplePlayer) throw new Error('No suitable player exists for API smoke checks');

const [sampleMapUid, sampleMap] = Object.entries(mapsSnapshot.maps ?? {})[0] ?? [];
if (!sampleMapUid || !sampleMap?.mapId) throw new Error('No suitable map exists for API smoke checks');

let advancedSample = null;
for (const [mapUid, map] of Object.entries(mapsSnapshot.maps ?? {})) {
  const divisions = mapRecordsSnapshot.maps?.[map?.mapId]?.divisions ?? {};
  const divisionEntry = Object.entries(divisions).find(
    ([, records]) => Array.isArray(records) && records.length > 0,
  );
  if (divisionEntry) {
    advancedSample = {
      mapUid,
      mapId: map.mapId,
      division: divisionEntry[0],
      records: divisionEntry[1],
    };
    break;
  }
}
if (!advancedSample) throw new Error('No suitable advanced leaderboard exists for API smoke checks');

const smokeIssuerToken = 'tm-league-smoke-issuer';
const smokeSigningSecret = 'tm-league-smoke-signing-secret-not-for-production';
const port = 8791;
const origin = `http://127.0.0.1:${port}`;
const detachedProcessGroup = process.platform !== 'win32';
const child = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  [
    '--yes',
    'wrangler@4.125.0',
    'dev',
    '--local',
    '--port',
    String(port),
    '--var',
    `TM_OPS_SESSION_ISSUER_TOKEN:${smokeIssuerToken}`,
    '--var',
    `TM_OPS_SESSION_SIGNING_SECRET:${smokeSigningSecret}`,
  ],
  {
    cwd: backendDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1' },
    detached: detachedProcessGroup,
  },
);

let childOutput = '';
child.stdout.on('data', (chunk) => {
  childOutput += chunk.toString();
});
child.stderr.on('data', (chunk) => {
  childOutput += chunk.toString();
});

async function waitForWorker() {
  const deadline = Date.now() + 60_000;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode != null) {
      throw new Error(`Wrangler exited before becoming ready (code ${child.exitCode})\n${childOutput}`);
    }
    try {
      const response = await fetch(`${origin}/v1/health`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
      lastError = new Error(`health returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for local Worker: ${lastError?.message ?? 'unknown error'}\n${childOutput}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function requestJson(
  pathname,
  { method = 'GET', expectedStatus = 200, headers = {}, body = undefined } = {},
) {
  const response = await fetch(`${origin}${pathname}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(5_000),
  });
  const responseBody = await response.json();
  assert(
    response.status === expectedStatus,
    `${method} ${pathname}: expected HTTP ${expectedStatus}, got ${response.status}: ${JSON.stringify(responseBody)}`,
  );
  return responseBody;
}

async function getJson(pathname, expectedStatus = 200, headers = {}) {
  return requestJson(pathname, { expectedStatus, headers });
}

async function postJson(pathname, value, expectedStatus = 200, headers = {}) {
  return requestJson(pathname, {
    method: 'POST',
    expectedStatus,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(value),
  });
}

function bearer(token) {
  return { Authorization: `Bearer ${token}` };
}

function signalWorker(signal) {
  if (child.exitCode != null || !child.pid) return;
  try {
    if (detachedProcessGroup) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

async function stopWorker() {
  if (child.exitCode != null) return;

  signalWorker('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 3_000)),
  ]);

  if (child.exitCode == null) signalWorker('SIGKILL');

  child.stdout.destroy();
  child.stderr.destroy();
  child.unref();
}

try {
  await waitForWorker();

  const health = await getJson('/v1/health');
  assert(health.status === 'ok', 'health.status must be ok');
  assert(health.service === 'tm-league-api', 'health.service must be tm-league-api');
  assert(health.apiVersion === 'v1', 'health.apiVersion must be v1');
  assert(health.leagueId === leagueId, `health.leagueId must be ${leagueId}`);
  assert(
    Number(health.playerSchemaVersion) === Number(playersSnapshot.schemaVersion),
    'health playerSchemaVersion must match active players snapshot',
  );

  const accountId = encodeURIComponent(samplePlayer.accountId);
  const discordId = encodeURIComponent(samplePlayer.discordId);
  const tmid = encodeURIComponent(samplePlayer.tmid);
  const leagueName = encodeURIComponent(samplePlayer.leagueName ?? samplePlayer.mleName);

  const byAccount = await getJson(`/v1/players/account/${accountId}`);
  const byDiscord = await getJson(`/v1/players/discord/${discordId}`);
  const byTmid = await getJson(`/v1/players/tmid/${tmid}`);
  const byName = await getJson(`/v1/players/name/${leagueName}`);

  for (const [label, player] of [
    ['account', byAccount],
    ['discord', byDiscord],
    ['tmid', byTmid],
    ['name', byName],
  ]) {
    assert(
      player.accountId === samplePlayer.accountId,
      `${label} player lookup did not resolve the same canonical accountId`,
    );
    assert(typeof player.leagueName === 'string', `${label} player lookup must expose leagueName`);
  }

  const searchName = String(samplePlayer.leagueName ?? samplePlayer.mleName);
  const search = await getJson(`/v1/players/search?q=${encodeURIComponent(searchName)}&limit=25`);
  assert(Array.isArray(search.players), 'player search must return players array');
  assert(
    search.players.some((player) => String(player.leagueName).toLocaleLowerCase('en-US') === searchName.toLocaleLowerCase('en-US')),
    'player search did not return the selected player',
  );

  const teams = await getJson('/v1/teams');
  assert(Array.isArray(teams.teams) && teams.teams.length > 0, '/v1/teams must return a non-empty teams array');

  const map = await getJson(`/v1/maps/${encodeURIComponent(sampleMapUid)}`);
  assert(map.mapUid === sampleMapUid, 'map lookup returned the wrong mapUid');
  assert(map.mapId === sampleMap.mapId, 'map lookup returned the wrong mapId');

  const prodAccess = await getJson(`/v1/prod/access/account/${accountId}`);
  assert(prodAccess.accountId === samplePlayer.accountId, 'PROD access lookup returned wrong accountId');
  assert(typeof prodAccess.authorized === 'boolean', 'PROD access must expose boolean authorized');
  assert(typeof prodAccess.advancedStats === 'boolean', 'PROD access must expose boolean advancedStats');
  assert(prodAccess.authMode === 'account_allowlist_v1', 'PROD access authMode contract changed unexpectedly');

  const advancedPath = `/v1/prod/advanced/maps/${encodeURIComponent(advancedSample.mapUid)}/leaderboards/${encodeURIComponent(advancedSample.division)}`;
  const unauthenticatedAdvanced = await getJson(advancedPath, 401);
  assert(
    unauthenticatedAdvanced.error === 'invalid_capability',
    'protected PROD data must reject requests without a capability',
  );

  const unauthenticatedSession = await getJson('/v1/auth/session', 401);
  assert(
    unauthenticatedSession.error === 'invalid_capability',
    'session inspection must reject requests without a capability',
  );

  const unauthorizedIssue = await postJson(
    '/v1/auth/sessions',
    {
      discordUserId: samplePlayer.discordId,
      tmAccountId: samplePlayer.accountId,
      source: 'prod-plugin',
      scopes: ['prod.control', 'stats.advanced'],
    },
    401,
  );
  assert(unauthorizedIssue.error === 'unauthorized', 'session issuance must require trusted issuer auth');

  const controlOnly = await postJson(
    '/v1/auth/sessions',
    {
      discordUserId: samplePlayer.discordId,
      tmAccountId: samplePlayer.accountId,
      source: 'prod-plugin',
      scopes: ['prod.control'],
    },
    200,
    bearer(smokeIssuerToken),
  );
  const insufficientAdvanced = await getJson(advancedPath, 403, bearer(controlOnly.capability));
  assert(insufficientAdvanced.error === 'insufficient_scope', 'protected PROD data must enforce stats.advanced');
  assert(insufficientAdvanced.requiredScope === 'stats.advanced', 'scope failure must identify stats.advanced');

  const issued = await postJson(
    '/v1/auth/sessions',
    {
      discordUserId: samplePlayer.discordId,
      tmAccountId: samplePlayer.accountId,
      source: 'prod-plugin',
      scopes: ['stats.advanced', 'prod.control'],
    },
    200,
    bearer(smokeIssuerToken),
  );
  assert(issued.status === 'ok', 'session issuance must return status ok');
  assert(typeof issued.capability === 'string' && issued.capability.startsWith('tmcap1.'), 'session issuance must return a signed capability');
  assert(issued.session.leagueId === leagueId, 'issued capability must be bound to active league');
  assert(issued.session.actor.discordUserId === String(samplePlayer.discordId), 'issued capability must retain Discord actor identity');
  assert(issued.session.actor.tmAccountId === String(samplePlayer.accountId), 'issued capability must retain TM account identity');
  assert(issued.session.source === 'prod-plugin', 'issued capability must retain source');
  assert(issued.session.slidingTtlSeconds === 3600, 'session sliding TTL must be one hour');
  assert(
    JSON.stringify(issued.session.scopes) === JSON.stringify(['prod.control', 'stats.advanced']),
    'issued capability scopes must be normalized without escalation',
  );

  const protectedAdvanced = await getJson(advancedPath, 200, bearer(issued.capability));
  assert(protectedAdvanced.mapUid === advancedSample.mapUid, 'protected PROD data returned wrong mapUid');
  assert(protectedAdvanced.division === String(advancedSample.division).toUpperCase(), 'protected PROD data returned wrong division');
  assert(Array.isArray(protectedAdvanced.records) && protectedAdvanced.records.length > 0, 'protected PROD data must return leaderboard records');

  const publicAdvancedCompatibility = await getJson(
    `/v1/maps/${encodeURIComponent(advancedSample.mapUid)}/leaderboards/${encodeURIComponent(advancedSample.division)}`,
  );
  assert(
    JSON.stringify(protectedAdvanced) === JSON.stringify(publicAdvancedCompatibility),
    'protected PROD migration route must preserve the existing leaderboard response contract',
  );

  const inspected = await getJson('/v1/auth/session', 200, bearer(issued.capability));
  assert(inspected.session.sessionId === issued.session.sessionId, 'session inspection must return same sessionId');
  assert(inspected.session.expiresAt === issued.session.expiresAt, 'inspection must not silently renew the session');

  const invalidActivity = await postJson(
    '/v1/auth/session/activity',
    { activityType: 'background_process_exists' },
    400,
    bearer(issued.capability),
  );
  assert(invalidActivity.error === 'invalid_activity_type', 'background process existence must not qualify for renewal');

  const renewed = await postJson(
    '/v1/auth/session/activity',
    { activityType: 'surface_viewed' },
    200,
    bearer(issued.capability),
  );
  assert(renewed.session.sessionId === issued.session.sessionId, 'renewal must preserve session identity');
  assert(
    JSON.stringify(renewed.session.scopes) === JSON.stringify(issued.session.scopes),
    'renewal must preserve scopes exactly',
  );
  assert(renewed.session.expiresAt >= issued.session.expiresAt, 'qualifying activity must not shorten expiry');
  assert(typeof renewed.capability === 'string' && renewed.capability.startsWith('tmcap1.'), 'renewal must return a replacement capability');

  const tamperedCapability = `${renewed.capability.slice(0, -1)}${renewed.capability.endsWith('A') ? 'B' : 'A'}`;
  const tampered = await getJson('/v1/auth/session', 401, bearer(tamperedCapability));
  assert(tampered.error === 'invalid_capability', 'tampered capabilities must fail signature validation');

  const invalidScopeIssue = await postJson(
    '/v1/auth/sessions',
    {
      discordUserId: samplePlayer.discordId,
      source: 'prod-plugin',
      scopes: ['nadeo.anything'],
    },
    400,
    bearer(smokeIssuerToken),
  );
  assert(invalidScopeIssue.error === 'invalid_scopes', 'issuer must not mint arbitrary scopes');

  const missingPlayer = await getJson('/v1/players/account/00000000-0000-0000-0000-000000000000', 404);
  assert(missingPlayer.error === 'player_not_found', 'missing player should return player_not_found');

  const missingRoute = await getJson('/v1/definitely-not-a-route', 404);
  assert(missingRoute.error === 'not_found', 'unknown v1 route should return not_found');

  const malformedPath = await getJson('/v1/players/account/%E0%A4%A', 400);
  assert(
    malformedPath.error === 'invalid_path_encoding',
    'malformed percent-encoding should be rejected as a client error',
  );

  const unsupportedMethod = await requestJson('/v1/health', {
    method: 'PUT',
    expectedStatus: 405,
  });
  assert(unsupportedMethod.error === 'method_not_allowed', 'unsupported methods should return method_not_allowed');

  const legacyHealth = await getJson('/health');
  assert(legacyHealth.status === 'ok', 'legacy /health compatibility route must remain healthy');
  assert(legacyHealth.legacyRoute === true, 'legacy /health must identify itself as compatibility route');

  console.log('TM League API local smoke checks passed.');
  console.log(`- league: ${leagueId}`);
  console.log(`- player: ${samplePlayer.leagueName ?? samplePlayer.mleName} (${samplePlayer.accountId})`);
  console.log(`- map: ${sampleMap.name} (${sampleMapUid})`);
  console.log(`- protected PROD map: ${advancedSample.mapUid} ${advancedSample.division}`);
  console.log(`- capability session: ${issued.session.sessionId}`);
} finally {
  await stopWorker();
}
