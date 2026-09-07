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

const players = Object.values(playersSnapshot.players ?? {});
const samplePlayer = players.find(
  (player) =>
    player?.accountId && player?.discordId && player?.tmid && (player?.leagueName || player?.mleName),
);
if (!samplePlayer) throw new Error('No suitable player exists for API smoke checks');

const [sampleMapUid, sampleMap] = Object.entries(mapsSnapshot.maps ?? {})[0] ?? [];
if (!sampleMapUid || !sampleMap?.mapId) throw new Error('No suitable map exists for API smoke checks');

const port = 8791;
const origin = `http://127.0.0.1:${port}`;
const detachedProcessGroup = process.platform !== 'win32';
const child = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['--yes', 'wrangler@4.125.0', 'dev', '--local', '--port', String(port)],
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

async function requestJson(pathname, { method = 'GET', expectedStatus = 200 } = {}) {
  const response = await fetch(`${origin}${pathname}`, {
    method,
    signal: AbortSignal.timeout(5_000),
  });
  const body = await response.json();
  assert(
    response.status === expectedStatus,
    `${method} ${pathname}: expected HTTP ${expectedStatus}, got ${response.status}: ${JSON.stringify(body)}`,
  );
  return body;
}

async function getJson(pathname, expectedStatus = 200) {
  return requestJson(pathname, { expectedStatus });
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
} finally {
  await stopWorker();
}
