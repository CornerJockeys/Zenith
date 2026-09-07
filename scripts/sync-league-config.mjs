import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const originalArgs = process.argv.slice(2);
const modulesArgIndex = originalArgs.indexOf('--modules');
const explicitModules = modulesArgIndex >= 0;
const defaultModules = [
  'plugin.prod',
  'overlay.obs',
  'bot.scrim',
  'plugin.ops',
  'shared.community-card',
];

function parseModules() {
  if (!explicitModules) return [...defaultModules];
  const value = originalArgs[modulesArgIndex + 1] ?? '';
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

const requestedModules = parseModules();
const communitySelected = requestedModules.includes('shared.community-card');
const prodSelected = requestedModules.includes('plugin.prod');

// The legacy implementation owns config validation and all non-asset generated outputs.
// Community-card asset generation is intentionally removed from that execution path so
// neither Community nor PROD owns the canonical team-logo source.
if (communitySelected) {
  const delegatedModules = requestedModules.filter((moduleId) => moduleId !== 'shared.community-card');
  if (delegatedModules.length === 0) delegatedModules.push('foundation.league-config');

  const delegatedArgs = [...originalArgs];
  if (explicitModules) {
    delegatedArgs[modulesArgIndex + 1] = delegatedModules.join(',');
  } else {
    delegatedArgs.push('--modules', delegatedModules.join(','));
  }
  process.argv = [process.argv[0], process.argv[1], ...delegatedArgs];
}

await import('./sync-league-config-impl.mjs');

if (!communitySelected && !prodSelected) {
  process.exit(process.exitCode ?? 0);
}

const leagueArgIndex = originalArgs.indexOf('--league');
const leagueId = leagueArgIndex >= 0 ? originalArgs[leagueArgIndex + 1] : '';
const checkOnly = originalArgs.includes('--check');

if (!leagueId || leagueId.startsWith('--')) {
  throw new Error('--league requires an explicit league ID');
}

const leagueDir = path.join(repoRoot, 'config', 'leagues', leagueId);
const league = JSON.parse(await fs.readFile(path.join(leagueDir, 'league.json'), 'utf8'));
const teams = JSON.parse(await fs.readFile(path.join(leagueDir, 'teams.json'), 'utf8'));
const canonicalTeamAssetDir = path.join(leagueDir, 'assets', 'teams');
const assetFailures = [];

async function writeOrCheck(filePath, contents) {
  if (checkOnly) {
    let existing;
    try {
      existing = await fs.readFile(filePath);
    } catch {
      assetFailures.push(`${path.relative(repoRoot, filePath)} is missing`);
      return;
    }
    if (!existing.equals(contents)) {
      assetFailures.push(`${path.relative(repoRoot, filePath)} is out of sync`);
    }
    return;
  }

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, contents);
}

for (const [teamKey, team] of Object.entries(teams.teams ?? {})) {
  if (!team.logoFile) continue;

  const sourcePath = path.join(canonicalTeamAssetDir, team.logoFile);
  let logo;
  try {
    logo = await fs.readFile(sourcePath);
  } catch (error) {
    throw new Error(
      `Canonical team asset is missing for ${teamKey}: ${path.relative(repoRoot, sourcePath)}`,
      { cause: error },
    );
  }

  if (prodSelected) {
    await writeOrCheck(
      path.join(repoRoot, 'prod-plugin', 'assets', 'teams', leagueId, team.logoFile),
      logo,
    );
  }

  if (communitySelected) {
    await writeOrCheck(
      path.join(
        repoRoot,
        'shared',
        'community-card',
        'assets',
        'teams',
        league.assetNamespace,
        teamKey.toLowerCase(),
        'logo.png',
      ),
      logo,
    );
  }
}

if (assetFailures.length > 0) {
  console.error('League presentation assets are not synchronized:');
  for (const failure of assetFailures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  const targets = [
    prodSelected ? 'PROD' : null,
    communitySelected ? 'Community card' : null,
  ].filter(Boolean).join(' + ');
  console.log(
    checkOnly
      ? `League presentation assets are synchronized for ${leagueId} [${targets}].`
      : `Synchronized league presentation assets for ${leagueId} [${targets}].`,
  );
}
