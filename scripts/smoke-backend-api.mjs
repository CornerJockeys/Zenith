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

const smokeIssuerToken = 'tm-league-smoke-issuer';
const smokeSigningSecret = 'tm-league-smoke-signing-secret-not-for-production';
const smokeBotServiceToken = 'zenith-smoke-bot-service-token-not-for-production';
const smokeDiscordId = '123456789012345678';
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
    '--var',
    `ZENITH_BOT_SERVICE_TOKEN:${smokeBotServiceToken}`,
  ],
  {
    cwd: backendDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1' },
    detached: detachedProcessGroup,
  },
);

let childOutput = '';
child.stdout.on('data', (chunk) => { childOutput += chunk.toString(); });
child.stderr.on('data', (chunk) => { childOutput += chunk.toString(); });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function signalWorker(signal) {
  if (child.exitCode != null || !child.pid) return;
  try {
    if (detachedProcessGroup) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

async function stopWorker() {
  if (child.exitCode != null) return;
  signalWorker('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  if (child.exitCode == null) signalWorker('SIGKILL');
  child.stdout.destroy();
  child.stderr.destroy();
  child.unref();
}

async function waitForWorker() {
  const deadline = Date.now() + 60_000;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode != null) {
      throw new Error(`Wrangler exited before becoming ready (code ${child.exitCode})\n${childOutput}`);
    }
    try {
      const response = await fetch(`${origin}/v1/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
      lastError = new Error(`health returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for local Worker: ${lastError?.message ?? 'unknown error'}\n${childOutput}`);
}

async function requestJson(
  pathname,
  { method = 'GET', expectedStatus = 200, headers = {}, body = undefined } = {},
) {
  const response = await fetch(`${origin}${pathname}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(5000),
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
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(value),
  });
}

async function deleteJson(pathname, expectedStatus = 200, headers = {}) {
  return requestJson(pathname, {
    method: 'DELETE',
    expectedStatus,
    headers,
  });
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

  const search = await getJson('/v1/players/search?q=Nobody&limit=25');
  assert(Array.isArray(search.players), 'player search must return players array');

  const teams = await getJson('/v1/teams');
  assert(Array.isArray(teams.teams), '/v1/teams must return a teams array');

  const missingPlayer = await getJson('/v1/players/account/00000000-0000-0000-0000-000000000000', 404);
  assert(missingPlayer.error === 'player_not_found', 'missing player should return player_not_found');

  const missingMap = await getJson('/v1/maps/zenith-smoke-missing-map', 404);
  assert(missingMap.error === 'map_not_found', 'missing map should return map_not_found');

  const protectedPath = '/v1/prod/advanced/maps/zenith-smoke-missing-map/leaderboards/TEST';
  const unauthenticatedAdvanced = await getJson(protectedPath, 401);
  assert(
    unauthenticatedAdvanced.error === 'invalid_capability',
    'protected PROD data must reject requests without a capability before data lookup',
  );

  const unauthenticatedSession = await getJson('/v1/auth/session', 401);
  assert(
    unauthenticatedSession.error === 'invalid_capability',
    'session inspection must reject requests without a capability',
  );

  const unauthorizedIssue = await postJson(
    '/v1/auth/sessions',
    {
      discordUserId: 'smoke-discord-user',
      tmAccountId: '00000000-0000-0000-0000-000000000000',
      source: 'prod-plugin',
      scopes: ['prod.control'],
    },
    401,
  );
  assert(unauthorizedIssue.error === 'unauthorized', 'session issuance must require trusted issuer auth');

  const issuerCannotRegister = await postJson(
    '/v1/players',
    {
      discordId: smokeDiscordId,
      discordName: 'Smoke Player',
      tmioLink: 'https://trackmania.io/#/player/00000000-0000-4000-8000-000000000000',
    },
    401,
    {
      Authorization: `Bearer ${smokeIssuerToken}`,
      'X-Discord-Actor-Id': smokeDiscordId,
    },
  );
  assert(
    issuerCannotRegister.error === 'unauthorized',
    'OPS session issuer credential must not authorize player registration',
  );

  const issuerCannotUnregister = await deleteJson(
    '/v1/players/tmid/TM999999',
    401,
    {
      Authorization: `Bearer ${smokeIssuerToken}`,
      'X-Discord-Actor-Id': smokeDiscordId,
    },
  );
  assert(
    issuerCannotUnregister.error === 'unauthorized',
    'OPS session issuer credential must not authorize player unregistration',
  );

  const missingUnregister = await deleteJson(
    '/v1/players/tmid/TM999999',
    404,
    {
      Authorization: `Bearer ${smokeBotServiceToken}`,
      'X-Discord-Actor-Id': smokeDiscordId,
    },
  );
  assert(
    missingUnregister.error === 'player_not_found',
    'authorized player unregistration should return player_not_found for an unknown TMID',
  );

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
  assert(unsupportedMethod.error === 'method_not_allowed', 'unsupported method should return method_not_allowed');

  console.log(`Backend API smoke checks passed for ${leagueId}.`);
  console.log(`- player fixtures present: ${Object.keys(playersSnapshot.players ?? {}).length}`);
  console.log('- bot service credential is isolated from OPS session issuance');
  console.log('- player unregister route requires bot service authentication');
  console.log('- empty league datasets are valid until authoritative Zenith imports are configured');
} finally {
  await stopWorker();
}
