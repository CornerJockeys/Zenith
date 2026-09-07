import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const leagueArgIndex = args.indexOf('--league');
const leagueId = leagueArgIndex >= 0 ? args[leagueArgIndex + 1] : '';
const modulesArgIndex = args.indexOf('--modules');
const modulesArg = modulesArgIndex >= 0 ? args[modulesArgIndex + 1] : '';

if (!leagueId || leagueId.startsWith('--')) {
  throw new Error('--league requires an explicit league ID');
}
if (modulesArgIndex >= 0 && (!modulesArg || modulesArg.startsWith('--'))) {
  throw new Error('--modules requires a comma-separated module list');
}

const registryPath = path.join(repoRoot, 'config', 'module-registry.json');
const moduleRegistry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
const knownModules = new Set(Object.keys(moduleRegistry.modules ?? {}));

const defaultConsumerModules = [
  'plugin.prod',
  'overlay.obs',
  'bot.scrim',
  'plugin.ops',
  'shared.community-card',
];
const selectedModules = new Set(
  modulesArgIndex >= 0
    ? modulesArg.split(',').map((value) => value.trim()).filter(Boolean)
    : defaultConsumerModules,
);

for (const moduleId of selectedModules) {
  if (!knownModules.has(moduleId)) {
    throw new Error(`Unknown module selected for config sync: ${moduleId}`);
  }
}

function moduleSelected(moduleId) {
  return selectedModules.has(moduleId);
}

function resolveRegistryPath(modulePath) {
  return modulePath.replaceAll('<LEAGUE_ID>', leagueId).replace(/\/$/, '');
}

async function assertSelectedModulePresent(moduleId) {
  const entry = moduleRegistry.modules?.[moduleId];
  if (!entry) throw new Error(`Unknown module: ${moduleId}`);
  const candidates = (entry.paths ?? []).map(resolveRegistryPath);
  if (candidates.length === 0) return;

  for (const candidate of candidates) {
    try {
      await fs.access(path.join(repoRoot, candidate));
      return;
    } catch {
      // Keep looking; a module may own more than one alternative path.
    }
  }

  throw new Error(
    `Selected module ${moduleId} is not present. Expected one of: ${candidates.join(', ')}`,
  );
}

for (const moduleId of selectedModules) {
  await assertSelectedModulePresent(moduleId);
}

// Transitional dependency until team assets move to a neutral canonical namespace.
if (moduleSelected('shared.community-card') && !moduleSelected('plugin.prod')) {
  throw new Error(
    'shared.community-card config sync currently requires plugin.prod because team logos are still sourced from prod-plugin/assets. Remove this temporary dependency during the neutral-assets modularization slice.',
  );
}

const sourceDir = path.join(repoRoot, 'config', 'leagues', leagueId);
const baseConfigFiles = ['league.json', 'teams.json', 'divisions.json', 'branding.json'];
const scrimConfigFiles = ['scrim-maps.json', 'scrim-room.json'];
const requiredConfigFiles = new Set(baseConfigFiles);
if (moduleSelected('bot.scrim')) {
  for (const fileName of scrimConfigFiles) requiredConfigFiles.add(fileName);
}

const parsed = {};
const raw = {};
for (const fileName of requiredConfigFiles) {
  const filePath = path.join(sourceDir, fileName);
  let contents;
  try {
    contents = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    throw new Error(`Required config for selected modules is missing: ${path.relative(repoRoot, filePath)}`, { cause: error });
  }
  raw[fileName] = contents;
  parsed[path.basename(fileName, '.json')] = JSON.parse(contents);
}

if (parsed.league.id !== leagueId) {
  throw new Error(`league.json id ${parsed.league.id} does not match requested league ${leagueId}`);
}
if (parsed.teams.leagueId !== leagueId) {
  throw new Error(`teams.json leagueId ${parsed.teams.leagueId} does not match ${leagueId}`);
}
if (parsed.divisions.leagueId !== leagueId) {
  throw new Error(`divisions.json leagueId ${parsed.divisions.leagueId} does not match ${leagueId}`);
}
if (parsed.branding.leagueId !== leagueId) {
  throw new Error(`branding.json leagueId ${parsed.branding.leagueId} does not match ${leagueId}`);
}

const needsPresentation = [
  'plugin.prod',
  'overlay.obs',
  'plugin.ops',
  'shared.community-card',
].some(moduleSelected);
if (needsPresentation) {
  const presentation = parsed.league.presentation;
  if (
    !presentation
    || !Array.isArray(presentation.demoMaps)
    || presentation.demoMaps.length === 0
    || presentation.demoMaps.some((mapName) => typeof mapName !== 'string' || !mapName.trim())
  ) {
    throw new Error('Selected presentation modules require league.json presentation.demoMaps');
  }
}

let scrimRules = null;
let scrimMaps = null;
let scrimRoom = null;
let integrationRules = null;

if (moduleSelected('bot.scrim')) {
  scrimRules = parsed.league.scrims;
  if (!scrimRules || !Array.isArray(scrimRules.queueDivisionOrder)) {
    throw new Error('bot.scrim requires league.json scrims.queueDivisionOrder');
  }
  if (!Number.isInteger(scrimRules.queueSize) || scrimRules.queueSize <= 0) {
    throw new Error('league.json scrims.queueSize must be a positive integer');
  }
  if (!Number.isInteger(scrimRules.mapsPerScrim) || scrimRules.mapsPerScrim <= 0) {
    throw new Error('league.json scrims.mapsPerScrim must be a positive integer');
  }
  for (const divisionCode of scrimRules.queueDivisionOrder) {
    if (!parsed.divisions.divisions[divisionCode]) {
      throw new Error(`scrims.queueDivisionOrder references unknown division ${divisionCode}`);
    }
  }
  if (
    !scrimRules.casualQueue
    || typeof scrimRules.casualQueue.enabled !== 'boolean'
    || typeof scrimRules.casualQueue.key !== 'string'
    || !scrimRules.casualQueue.key.trim()
    || typeof scrimRules.casualQueue.label !== 'string'
    || !scrimRules.casualQueue.label.trim()
  ) {
    throw new Error('league.json scrims.casualQueue must define enabled, key, and label');
  }
  if (
    !scrimRules.eligibility
    || !Number.isInteger(scrimRules.eligibility.pointsPerValidScrim)
    || scrimRules.eligibility.pointsPerValidScrim <= 0
    || !Number.isInteger(scrimRules.eligibility.requiredPoints)
    || scrimRules.eligibility.requiredPoints <= 0
  ) {
    throw new Error(
      'league.json scrims.eligibility must define positive integer pointsPerValidScrim and requiredPoints',
    );
  }

  scrimMaps = parsed['scrim-maps'];
  if (scrimMaps.leagueId !== leagueId) {
    throw new Error(`scrim-maps.json leagueId ${scrimMaps.leagueId} does not match ${leagueId}`);
  }
  if (!scrimMaps.policy || !Number.isInteger(scrimMaps.policy.historyDays) || scrimMaps.policy.historyDays <= 0) {
    throw new Error('scrim-maps.json policy.historyDays must be a positive integer');
  }
  if (
    typeof scrimMaps.policy.candidateFraction !== 'number'
    || scrimMaps.policy.candidateFraction <= 0
    || scrimMaps.policy.candidateFraction > 1
  ) {
    throw new Error('scrim-maps.json policy.candidateFraction must be greater than 0 and at most 1');
  }
  if (
    !Number.isInteger(scrimMaps.policy.minCandidatePoolSize)
    || scrimMaps.policy.minCandidatePoolSize <= 0
  ) {
    throw new Error('scrim-maps.json policy.minCandidatePoolSize must be a positive integer');
  }
  if (!scrimMaps.queueVariants || typeof scrimMaps.queueVariants !== 'object') {
    throw new Error('scrim-maps.json queueVariants is required');
  }
  if (!Array.isArray(scrimMaps.maps) || scrimMaps.maps.length < scrimRules.mapsPerScrim) {
    throw new Error(`scrim-maps.json must contain at least ${scrimRules.mapsPerScrim} maps`);
  }
  const queueKeys = [...scrimRules.queueDivisionOrder];
  if (scrimRules.casualQueue.enabled) queueKeys.push(scrimRules.casualQueue.key);
  const mapKeys = new Set();
  const activeMaps = scrimMaps.maps.filter((map) => map.active === true);
  if (activeMaps.length < scrimRules.mapsPerScrim) {
    throw new Error(`scrim-maps.json must contain at least ${scrimRules.mapsPerScrim} active maps`);
  }
  for (const map of scrimMaps.maps) {
    if (typeof map.key !== 'string' || !map.key.trim() || mapKeys.has(map.key)) {
      throw new Error(`scrim-maps.json contains an invalid or duplicate map key: ${map.key}`);
    }
    mapKeys.add(map.key);
    if (typeof map.displayName !== 'string' || !map.displayName.trim()) {
      throw new Error(`scrim-maps.json map ${map.key} requires displayName`);
    }
    if (typeof map.active !== 'boolean') {
      throw new Error(`scrim-maps.json map ${map.key} requires boolean active`);
    }
    if (!map.variants || typeof map.variants !== 'object') {
      throw new Error(`scrim-maps.json map ${map.key} requires variants`);
    }
  }
  for (const queueKey of queueKeys) {
    const variantKey = scrimMaps.queueVariants[queueKey];
    if (typeof variantKey !== 'string' || !variantKey.trim()) {
      throw new Error(`scrim-maps.json queueVariants is missing ${queueKey}`);
    }
    for (const map of activeMaps) {
      const variant = map.variants[variantKey];
      if (
        !variant
        || typeof variant.uid !== 'string'
        || !variant.uid.trim()
        || typeof variant.name !== 'string'
        || !variant.name.trim()
      ) {
        throw new Error(`scrim-maps.json active map ${map.key} is missing variant ${variantKey}`);
      }
    }
  }

  scrimRoom = parsed['scrim-room'];
  if (scrimRoom.leagueId !== leagueId) {
    throw new Error(`scrim-room.json leagueId ${scrimRoom.leagueId} does not match ${leagueId}`);
  }
  if (typeof scrimRoom.enabled !== 'boolean') {
    throw new Error('scrim-room.json enabled must be boolean');
  }
  if (!Number.isInteger(scrimRoom.clubId) || scrimRoom.clubId <= 0) {
    throw new Error('scrim-room.json clubId must be a positive integer');
  }
  if (!scrimRoom.enabled) {
    if (scrimRoom.naming !== null || scrimRoom.policy !== null) {
      throw new Error('disabled scrim-room.json must keep naming and policy null');
    }
  } else {
    if (!scrimRoom.naming || typeof scrimRoom.naming !== 'object') {
      throw new Error('enabled scrim-room.json requires naming configuration');
    }
    if (!scrimRoom.policy || typeof scrimRoom.policy !== 'object') {
      throw new Error('enabled scrim-room.json requires room policy configuration');
    }
  }

  integrationRules = parsed.league.integration;
  if (
    !integrationRules
    || typeof integrationRules.provider !== 'string'
    || !integrationRules.provider.trim()
    || !['required', 'optional', 'disabled'].includes(integrationRules.mode)
  ) {
    throw new Error('bot.scrim requires league.json integration with provider and mode');
  }
}

let leaderboardRules = null;
if (moduleSelected('plugin.ops')) {
  leaderboardRules = parsed.league.leaderboards;
  if (!leaderboardRules || !Array.isArray(leaderboardRules.viewOrder)) {
    throw new Error('plugin.ops requires league.json leaderboards.viewOrder');
  }
  if (!leaderboardRules.combinedViews || typeof leaderboardRules.combinedViews !== 'object') {
    throw new Error('plugin.ops requires league.json leaderboards.combinedViews');
  }
  for (const [viewId, members] of Object.entries(leaderboardRules.combinedViews)) {
    if (!Array.isArray(members) || members.length === 0) {
      throw new Error(`leaderboards.combinedViews.${viewId} must contain at least one division`);
    }
    for (const divisionCode of members) {
      if (!parsed.divisions.divisions[divisionCode]) {
        throw new Error(`leaderboards.combinedViews.${viewId} references unknown division ${divisionCode}`);
      }
    }
  }
  for (const viewId of leaderboardRules.viewOrder) {
    if (!parsed.divisions.divisions[viewId] && !leaderboardRules.combinedViews[viewId]) {
      throw new Error(`leaderboards.viewOrder references unknown view ${viewId}`);
    }
  }
}

const failures = [];

async function writeOrCheck(filePath, contents) {
  const expected = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');

  if (checkOnly) {
    let existing = null;
    try {
      existing = await fs.readFile(filePath);
    } catch {
      failures.push(`${path.relative(repoRoot, filePath)} is missing`);
      return;
    }

    if (!existing.equals(expected)) {
      failures.push(`${path.relative(repoRoot, filePath)} is out of sync`);
    }
    return;
  }

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, expected);
}

const {
  scrims: _scrims,
  integration: _integration,
  leaderboards: _leaderboards,
  ...sharedLeagueConfig
} = parsed.league;
const payload = {
  league: sharedLeagueConfig,
  teams: parsed.teams,
  divisions: parsed.divisions,
  branding: parsed.branding,
};

if (moduleSelected('plugin.prod')) {
  const activeLeagueConfig = `${JSON.stringify({ schemaVersion: 1, leagueId }, null, 2)}\n`;
  await writeOrCheck(
    path.join(repoRoot, 'prod-plugin', 'data', 'active-league.json'),
    activeLeagueConfig,
  );

  const prodOutputDir = path.join(repoRoot, 'prod-plugin', 'data', 'leagues', leagueId);
  const prodConfigFiles = [...baseConfigFiles];
  if (moduleSelected('bot.scrim')) prodConfigFiles.push(...scrimConfigFiles);
  for (const fileName of prodConfigFiles) {
    await writeOrCheck(path.join(prodOutputDir, fileName), raw[fileName]);
  }
}

if (moduleSelected('overlay.obs')) {
  const obsGenerated = `// GENERATED FILE. Source: config/leagues/${leagueId}/*.json\n// Run: node scripts/sync-league-config.mjs --league ${leagueId}\n// Do not edit this file by hand.\nwindow.TM_LEAGUE_CONFIG = Object.freeze(${JSON.stringify(payload, null, 2)});\n`;
  await writeOrCheck(
    path.join(repoRoot, 'obs-overlay', 'js', 'league-config.generated.js'),
    obsGenerated,
  );
}

if (moduleSelected('bot.scrim')) {
  const botGenerated = `// GENERATED FILE. Source: config/leagues/${leagueId}/*.json\n// Run: node scripts/sync-league-config.mjs --league ${leagueId}\n// Do not edit this file by hand.\nexport const TM_LEAGUE_CONFIG = ${JSON.stringify(payload, null, 2)} as const;\n`;
  await writeOrCheck(
    path.join(repoRoot, 'bot', leagueId, 'scrim', 'src', 'generated', 'league-config.generated.ts'),
    botGenerated,
  );

  const botScrimRulesGenerated = `// GENERATED FILE. Source: config/leagues/${leagueId}/league.json\n// Run: node scripts/sync-league-config.mjs --league ${leagueId}\n// Do not edit this file by hand.\nexport const TM_SCRIM_RULES = ${JSON.stringify(scrimRules, null, 2)} as const;\n`;
  await writeOrCheck(
    path.join(repoRoot, 'bot', leagueId, 'scrim', 'src', 'generated', 'scrim-rules.generated.ts'),
    botScrimRulesGenerated,
  );

  const botScrimMapsGenerated = `// GENERATED FILE. Source: config/leagues/${leagueId}/scrim-maps.json\n// Run: node scripts/sync-league-config.mjs --league ${leagueId}\n// Do not edit this file by hand.\nexport const TM_SCRIM_MAPS = ${JSON.stringify(scrimMaps, null, 2)} as const;\n`;
  await writeOrCheck(
    path.join(repoRoot, 'bot', leagueId, 'scrim', 'src', 'generated', 'scrim-maps.generated.ts'),
    botScrimMapsGenerated,
  );

  const botScrimRoomGenerated = `// GENERATED FILE. Source: config/leagues/${leagueId}/scrim-room.json\n// Run: node scripts/sync-league-config.mjs --league ${leagueId}\n// Do not edit this file by hand.\nexport const TM_SCRIM_ROOM_CONFIG = ${JSON.stringify(scrimRoom, null, 2)} as const;\n`;
  await writeOrCheck(
    path.join(repoRoot, 'bot', leagueId, 'scrim', 'src', 'generated', 'scrim-room.generated.ts'),
    botScrimRoomGenerated,
  );

  const botIntegrationGenerated = `// GENERATED FILE. Source: config/leagues/${leagueId}/league.json\n// Run: node scripts/sync-league-config.mjs --league ${leagueId}\n// Do not edit this file by hand.\nexport const TM_LEAGUE_INTEGRATION = ${JSON.stringify(integrationRules, null, 2)} as const;\n`;
  await writeOrCheck(
    path.join(repoRoot, 'bot', leagueId, 'scrim', 'src', 'generated', 'league-integration.generated.ts'),
    botIntegrationGenerated,
  );
}

if (moduleSelected('plugin.ops')) {
  const opsLeagueConfig = `${JSON.stringify({
    schemaVersion: 1,
    leagueId,
    divisions: parsed.divisions,
    leaderboards: leaderboardRules,
  }, null, 2)}\n`;
  await writeOrCheck(
    path.join(repoRoot, 'ops-plugin', 'data', 'league-config.generated.json'),
    opsLeagueConfig,
  );
}

if (moduleSelected('shared.community-card')) {
  const prodTeamAssetDir = path.join(repoRoot, 'prod-plugin', 'assets', 'teams', leagueId);
  const communityTeamAssetDir = path.join(
    repoRoot,
    'shared',
    'community-card',
    'assets',
    'teams',
    parsed.league.assetNamespace,
  );

  for (const [teamKey, team] of Object.entries(parsed.teams.teams)) {
    if (!team.logoFile) continue;

    const sourcePath = path.join(prodTeamAssetDir, team.logoFile);
    const outputPath = path.join(communityTeamAssetDir, teamKey.toLowerCase(), 'logo.png');
    const logo = await fs.readFile(sourcePath);
    await writeOrCheck(outputPath, logo);
  }
}

if (failures.length > 0) {
  console.error('League configuration outputs are not synchronized:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  const moduleSummary = [...selectedModules].sort().join(', ') || '(foundation only)';
  console.log(
    checkOnly
      ? `League configuration outputs are synchronized for ${leagueId} [${moduleSummary}].`
      : `Synchronized league configuration outputs for ${leagueId} [${moduleSummary}].`,
  );
}
