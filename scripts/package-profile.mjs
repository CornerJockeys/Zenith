import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

function readArg(name) {
  const index = args.indexOf(name);
  if (index < 0) return '';
  const value = args[index + 1] ?? '';
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

const profileId = readArg('--profile');
if (!profileId) throw new Error('--profile requires a profile ID');

const profilePath = path.join(repoRoot, 'config', 'profiles', `${profileId}.json`);
const profile = JSON.parse(await fs.readFile(profilePath, 'utf8'));
if (profile.id !== profileId) {
  throw new Error(`Profile id ${profile.id} does not match requested profile ${profileId}`);
}

const registryPath = path.join(repoRoot, 'config', 'module-registry.json');
const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
const modules = registry.modules ?? {};
const resolved = new Set();
const visiting = new Set();

function resolveModule(moduleId) {
  const entry = modules[moduleId];
  if (!entry) throw new Error(`Unknown module in profile ${profileId}: ${moduleId}`);
  if (resolved.has(moduleId)) return;
  if (visiting.has(moduleId)) throw new Error(`Module dependency cycle detected at ${moduleId}`);

  visiting.add(moduleId);
  for (const dependency of entry.dependsOn ?? []) resolveModule(dependency);
  visiting.delete(moduleId);
  resolved.add(moduleId);
}

for (const moduleId of profile.modules ?? []) resolveModule(moduleId);

const leagueId = profile.leagueId == null ? null : String(profile.leagueId).trim();
if (resolved.has('backend.api') && !leagueId) {
  throw new Error('backend.api packaging requires a profile with an explicit leagueId');
}

const defaultOut = path.join(repoRoot, 'dist', 'profiles', profileId);
const outputDir = path.resolve(readArg('--out') || defaultOut);
if (outputDir === repoRoot || !outputDir.startsWith(`${repoRoot}${path.sep}`)) {
  throw new Error('--out must point to a directory inside the repository working tree');
}

await fs.rm(outputDir, { recursive: true, force: true });
await fs.mkdir(outputDir, { recursive: true });

async function copyRelative(relativePath) {
  const normalized = relativePath.replaceAll('<LEAGUE_ID>', leagueId ?? '');
  if (!leagueId && relativePath.includes('<LEAGUE_ID>')) {
    throw new Error(`Module path ${relativePath} requires a leagueId`);
  }

  const source = path.join(repoRoot, normalized);
  const destination = path.join(outputDir, normalized);
  try {
    await fs.access(source);
  } catch {
    throw new Error(`Selected package path is missing: ${normalized}`);
  }

  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(source, destination, { recursive: true });
}

await copyRelative('README.md');
await copyRelative('config/module-registry.json');
await copyRelative(`config/profiles/${profileId}.json`);

for (const moduleId of resolved) {
  for (const modulePath of modules[moduleId].paths ?? []) {
    await copyRelative(modulePath);
  }
}

let assetNamespace = null;
if (leagueId) {
  await copyRelative(`config/leagues/${leagueId}`);
  const league = JSON.parse(
    await fs.readFile(path.join(repoRoot, 'config', 'leagues', leagueId, 'league.json'), 'utf8'),
  );
  assetNamespace = String(league.assetNamespace ?? leagueId).trim() || leagueId;
}

if (resolved.has('backend.api')) {
  const sourceLeagueData = path.join(repoRoot, 'backend', 'data', 'leagues', leagueId);
  try {
    await fs.access(sourceLeagueData);
  } catch {
    throw new Error(`backend.api selected but no backend snapshots exist for league ${leagueId}`);
  }

  await fs.mkdir(path.join(outputDir, 'backend', 'data', 'leagues'), { recursive: true });
  await fs.cp(
    sourceLeagueData,
    path.join(outputDir, 'backend', 'data', 'leagues', leagueId),
    { recursive: true },
  );
  await fs.writeFile(
    path.join(outputDir, 'backend', 'data', 'active-league.json'),
    `${JSON.stringify({ schemaVersion: 1, leagueId }, null, 2)}\n`,
  );

  const adapter = `import activeLeague from "../../data/active-league.json";\nimport maps from "../../data/leagues/${leagueId}/maps.json";\nimport players from "../../data/leagues/${leagueId}/players.json";\nimport mapRecords from "../../data/leagues/${leagueId}/map-records.json";\nimport clubTags from "../../data/leagues/${leagueId}/club-tags.json";\nimport prodWhitelist from "../../data/leagues/${leagueId}/prod-whitelist.json";\n\nexport const ACTIVE_LEAGUE_ID = String(activeLeague.leagueId ?? "").trim();\nif (ACTIVE_LEAGUE_ID !== ${JSON.stringify(leagueId)}) {\n  throw new Error(\`Packaged backend expected league ${leagueId}, received \${ACTIVE_LEAGUE_ID || "(missing)"}\`);\n}\n\nexport const mapsSnapshot = maps;\nexport const playersSnapshot = players;\nexport const mapRecordsSnapshot = mapRecords;\nexport const clubTagsSnapshot = clubTags;\nexport const prodWhitelistSnapshot = prodWhitelist;\n`;
  await fs.writeFile(path.join(outputDir, 'backend', 'api', 'src', 'league-data.js'), adapter);
}

async function keepOnlyChildren(relativeDir, allowed) {
  const directory = path.join(outputDir, relativeDir);
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!allowed.has(entry.name)) {
      await fs.rm(path.join(directory, entry.name), { recursive: true, force: true });
    }
  }
}

if (leagueId) {
  await keepOnlyChildren('prod-plugin/data/leagues', new Set([leagueId]));
  await keepOnlyChildren('prod-plugin/assets/teams', new Set([leagueId]));
  if (assetNamespace) {
    await keepOnlyChildren('shared/community-card/assets/teams', new Set([assetNamespace]));
  }
}

function run(command, commandArgs, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${commandArgs.join(' ')} exited with code ${code}`));
    });
  });
}

if (leagueId && resolved.has('foundation.league-config')) {
  await run(
    process.execPath,
    [
      'scripts/sync-league-config.mjs',
      '--league',
      leagueId,
      '--modules',
      [...resolved].sort().join(','),
    ],
    outputDir,
  );
}

const manifest = {
  schemaVersion: 1,
  profileId,
  leagueId,
  modules: [...resolved].sort(),
};
await fs.writeFile(
  path.join(outputDir, 'TMLEAGUESETUP-PACKAGE.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

console.log(`Packaged profile ${profileId} to ${path.relative(repoRoot, outputDir)}.`);
