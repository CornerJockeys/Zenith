import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(repoRoot, 'backend', 'api');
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
  assert(health.readiness?.opsControlPersistence?.configured === true, 'health must report the configured local D1 persistence binding');
  assert(health.readiness?.opsControlPersistence?.binding === 'OPS_CONTROL_DB', 'health must name expected persistence binding');
  const serializedHealth = JSON.stringify(health);
  assert(!serializedHealth.includes(issuerToken), 'health leaked issuer credential');
  assert(!serializedHealth.includes(signingSecret), 'health leaked signing credential');

  const protectedPath = '/v1/prod/advanced/maps/zenith-readiness-missing-map/leaderboards/TEST';
  const unauthorizedResponse = await fetch(`${origin}${protectedPath}`, { signal: AbortSignal.timeout(5000) });
  const unauthorizedBody = await unauthorizedResponse.json();
  assert(unauthorizedResponse.status === 401, `protected PROD route without token returned ${unauthorizedResponse.status}`);
  assert(unauthorizedBody.error === 'invalid_capability', 'protected PROD route must authenticate before data lookup');
  assert(unauthorizedResponse.headers.get('Cache-Control') === 'no-store', 'protected auth failure must be no-store');

  console.log('Backend readiness signal checks passed.');
  console.log('- capability readiness: visible without secrets');
  console.log('- OPS persistence readiness: configured through the local D1 binding');
  console.log('- protected PROD authentication failures: no-store');
  console.log('- checks do not require fabricated league player or leaderboard fixtures');
} finally {
  await stopWorker();
}
