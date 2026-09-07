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
const dataDir = path.join(repoRoot, 'backend', 'data', 'leagues', leagueId);
const playersSnapshot = JSON.parse(await fs.readFile(path.join(dataDir, 'players.json'), 'utf8'));
const mapsSnapshot = JSON.parse(await fs.readFile(path.join(dataDir, 'maps.json'), 'utf8'));
const recordsSnapshot = JSON.parse(await fs.readFile(path.join(dataDir, 'map-records.json'), 'utf8'));

const player = Object.values(playersSnapshot.players ?? {}).find(
  (candidate) => candidate?.discordId && candidate?.accountId,
);
if (!player) throw new Error('No player available for readiness check');

let advancedSample = null;
for (const [mapUid, map] of Object.entries(mapsSnapshot.maps ?? {})) {
  const divisions = recordsSnapshot.maps?.[map?.mapId]?.divisions ?? {};
  const division = Object.entries(divisions).find(([, records]) => Array.isArray(records) && records.length > 0);
  if (division) {
    advancedSample = { mapUid, division: division[0] };
    break;
  }
}
if (!advancedSample) throw new Error('No advanced leaderboard available for readiness check');

const issuerToken = 'readiness-smoke-issuer';
const signingSecret = 'readiness-smoke-signing-secret-not-for-production';
const port = 8792;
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
    `TM_OPS_SESSION_ISSUER_TOKEN:${issuerToken}`,
    '--var',
    `TM_OPS_SESSION_SIGNING_SECRET:${signingSecret}`,
  ],
  {
    cwd: backendDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1' },
    detached: detachedProcessGroup,
  },
);

let output = '';
child.stdout.on('data', (chunk) => { output += chunk.toString(); });
child.stderr.on('data', (chunk) => { output += chunk.toString(); });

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
      throw new Error(`Wrangler exited early (${child.exitCode})\n${output}`);
    }
    try {
      const response = await fetch(`${origin}/v1/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Worker readiness timeout: ${lastError?.message ?? 'unknown'}\n${output}`);
}

try {
  await waitForWorker();

  const healthResponse = await fetch(`${origin}/v1/health`, { signal: AbortSignal.timeout(5000) });
  const health = await healthResponse.json();
  assert(healthResponse.ok, `health returned HTTP ${healthResponse.status}`);
  assert(health.readiness?.capabilitySessions?.configured === true, 'health must report local capability secrets configured');
  assert(health.readiness?.capabilitySessions?.slidingTtlSeconds === 3600, 'health must report one-hour sliding TTL');
  assert(health.readiness?.opsControlPersistence?.configured === false, 'health must report persistence unbound in local smoke');
  assert(health.readiness?.opsControlPersistence?.binding === 'OPS_CONTROL_DB', 'health must name expected persistence binding');
  const serializedHealth = JSON.stringify(health);
  assert(!serializedHealth.includes(issuerToken), 'health leaked issuer credential');
  assert(!serializedHealth.includes(signingSecret), 'health leaked signing credential');

  const advancedPath = `/v1/prod/advanced/maps/${encodeURIComponent(advancedSample.mapUid)}/leaderboards/${encodeURIComponent(advancedSample.division)}`;
  const unauthorizedResponse = await fetch(`${origin}${advancedPath}`, { signal: AbortSignal.timeout(5000) });
  assert(unauthorizedResponse.status === 401, `protected PROD route without token returned ${unauthorizedResponse.status}`);
  assert(unauthorizedResponse.headers.get('Cache-Control') === 'no-store', 'protected auth failure must be no-store');

  const issueResponse = await fetch(`${origin}/v1/auth/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${issuerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      discordUserId: String(player.discordId),
      tmAccountId: String(player.accountId),
      source: 'prod-plugin',
      scopes: ['stats.advanced'],
    }),
    signal: AbortSignal.timeout(5000),
  });
  assert(issueResponse.ok, `capability issuance returned HTTP ${issueResponse.status}`);
  const issued = await issueResponse.json();

  const protectedResponse = await fetch(`${origin}${advancedPath}`, {
    headers: { Authorization: `Bearer ${issued.capability}` },
    signal: AbortSignal.timeout(5000),
  });
  assert(protectedResponse.ok, `protected PROD route returned HTTP ${protectedResponse.status}`);
  assert(protectedResponse.headers.get('Cache-Control') === 'no-store', 'protected PROD data must be no-store');
  const protectedBody = await protectedResponse.json();
  assert(Array.isArray(protectedBody.records) && protectedBody.records.length > 0, 'protected PROD response has no records');

  console.log('Backend readiness signal checks passed.');
  console.log('- capability readiness: visible without secrets');
  console.log('- OPS persistence readiness: visible');
  console.log('- protected PROD responses: no-store');
} finally {
  await stopWorker();
}
