import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const profileArgIndex = args.indexOf('--profile');
const profileId = profileArgIndex >= 0 ? args[profileArgIndex + 1] : '';
const formatArgIndex = args.indexOf('--format');
const format = formatArgIndex >= 0 ? args[formatArgIndex + 1] : 'json';
const checkPaths = args.includes('--check-paths');

if (!profileId || profileId.startsWith('--')) {
  throw new Error('--profile requires an explicit profile ID');
}
if (!['json', 'csv'].includes(format)) {
  throw new Error('--format must be json or csv');
}

const registryPath = path.join(repoRoot, 'config', 'module-registry.json');
const profilePath = path.join(repoRoot, 'config', 'profiles', `${profileId}.json`);
const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
const profile = JSON.parse(await fs.readFile(profilePath, 'utf8'));

if (profile.id !== profileId) {
  throw new Error(`Profile id ${profile.id} does not match requested profile ${profileId}`);
}
if (!Array.isArray(profile.modules) || profile.modules.length === 0) {
  throw new Error(`Profile ${profileId} must declare at least one module`);
}

const modules = registry.modules ?? {};
const resolved = new Set();
const visiting = new Set();

function visit(moduleId, chain = []) {
  const entry = modules[moduleId];
  if (!entry) {
    const prefix = chain.length > 0 ? `${chain.join(' -> ')} -> ` : '';
    throw new Error(`Unknown module in profile dependency graph: ${prefix}${moduleId}`);
  }
  if (resolved.has(moduleId)) return;
  if (visiting.has(moduleId)) {
    throw new Error(`Module dependency cycle detected: ${[...chain, moduleId].join(' -> ')}`);
  }

  visiting.add(moduleId);
  for (const dependency of entry.dependsOn ?? []) {
    visit(dependency, [...chain, moduleId]);
  }
  visiting.delete(moduleId);
  resolved.add(moduleId);
}

for (const moduleId of profile.modules) visit(moduleId);

const missingTemporarySyncDependencies = [];
for (const moduleId of resolved) {
  for (const dependency of modules[moduleId]?.temporarySyncDependsOn ?? []) {
    if (!resolved.has(dependency)) {
      missingTemporarySyncDependencies.push({ moduleId, dependency });
    }
  }
}
if (missingTemporarySyncDependencies.length > 0) {
  const details = missingTemporarySyncDependencies
    .map(({ moduleId, dependency }) => `${moduleId} -> ${dependency}`)
    .join(', ');
  throw new Error(`Profile ${profileId} is missing temporary sync dependencies: ${details}`);
}

if (checkPaths) {
  for (const moduleId of resolved) {
    const entry = modules[moduleId];
    const declaredPaths = entry.paths ?? [];
    if (declaredPaths.length === 0) continue;

    const candidates = declaredPaths.map((modulePath) => {
      if (modulePath.includes('<LEAGUE_ID>') && !profile.leagueId) {
        throw new Error(`Module ${moduleId} requires a leagueId to resolve path ${modulePath}`);
      }
      return modulePath
        .replaceAll('<LEAGUE_ID>', profile.leagueId ?? '')
        .replace(/\/$/, '');
    });

    let found = false;
    for (const candidate of candidates) {
      try {
        await fs.access(path.join(repoRoot, candidate));
        found = true;
        break;
      } catch {
        // Continue through candidate paths.
      }
    }
    if (!found) {
      throw new Error(`Profile ${profileId} selects ${moduleId}, but no declared module path exists: ${candidates.join(', ')}`);
    }
  }
}

const orderedModules = [...resolved].sort();
const result = {
  schemaVersion: 1,
  profileId,
  leagueId: profile.leagueId ?? null,
  declaredModules: profile.modules,
  resolvedModules: orderedModules,
};

if (format === 'csv') {
  process.stdout.write(orderedModules.join(','));
} else {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
