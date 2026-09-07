import { promises as fs } from 'node:fs';
import path from 'node:path';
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

const leagueId = readArg('--league');
if (!leagueId) throw new Error('--league requires an explicit league ID');

const configDir = path.join(repoRoot, 'config', 'leagues', leagueId);
const dataDir = path.join(repoRoot, 'backend', 'data', 'leagues', leagueId);

async function readJson(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`Failed to read ${path.relative(repoRoot, filePath)}: ${error.message}`);
  }
}

const [league, teamsConfig, divisionsConfig, playersSnapshot, mapsSnapshot, clubTagsSnapshot] =
  await Promise.all([
    readJson(path.join(configDir, 'league.json')),
    readJson(path.join(configDir, 'teams.json')),
    readJson(path.join(configDir, 'divisions.json')),
    readJson(path.join(dataDir, 'players.json')),
    readJson(path.join(dataDir, 'maps.json')),
    readJson(path.join(dataDir, 'club-tags.json')),
  ]);

const failures = [];
const warnings = [];

function fail(message) {
  failures.push(message);
}

function warn(message) {
  warnings.push(message);
}

function clean(value) {
  return String(value ?? '').trim();
}

function upper(value) {
  return clean(value).toUpperCase();
}

function collectDuplicates(entries, label, { caseInsensitive = false } = {}) {
  const seen = new Map();
  for (const [owner, rawValue] of entries) {
    const value = clean(rawValue);
    if (!value) continue;
    const key = caseInsensitive ? value.toLocaleLowerCase('en-US') : value;
    const owners = seen.get(key) ?? [];
    owners.push(owner);
    seen.set(key, owners);
  }

  for (const [value, owners] of seen.entries()) {
    if (owners.length > 1) {
      fail(`Duplicate ${label} ${JSON.stringify(value)} used by: ${owners.join(', ')}`);
    }
  }
}

if (league.id !== leagueId) {
  fail(`League config id ${JSON.stringify(league.id)} does not match requested league ${leagueId}`);
}
if (teamsConfig.leagueId !== leagueId) {
  fail(`teams.json leagueId ${JSON.stringify(teamsConfig.leagueId)} does not match ${leagueId}`);
}
if (divisionsConfig.leagueId !== leagueId) {
  fail(`divisions.json leagueId ${JSON.stringify(divisionsConfig.leagueId)} does not match ${leagueId}`);
}

const configuredTeams = teamsConfig.teams ?? {};
const configuredDivisions = divisionsConfig.divisions ?? {};
const divisionKeys = new Set(Object.keys(configuredDivisions).map(upper));
const teamAliases = new Map();

for (const [teamKey, team] of Object.entries(configuredTeams)) {
  const displayName = clean(team.displayName);
  const clubTag = clean(team.clubTag);
  if (!displayName) fail(`Configured team ${teamKey} is missing displayName`);
  if (!clubTag) fail(`Configured team ${teamKey} is missing clubTag`);
  if (clubTag.length > 4) fail(`Configured team ${teamKey} clubTag ${clubTag} exceeds the 4-character room-name limit`);

  for (const alias of [teamKey, displayName]) {
    if (!clean(alias)) continue;
    const key = upper(alias);
    if (teamAliases.has(key) && teamAliases.get(key) !== teamKey) {
      fail(`Team alias ${JSON.stringify(alias)} resolves to more than one configured team`);
    }
    teamAliases.set(key, teamKey);
  }
}

collectDuplicates(
  Object.entries(configuredTeams).map(([teamKey, team]) => [teamKey, team.clubTag]),
  'configured team clubTag',
  { caseInsensitive: true },
);

const divisionOrder = divisionsConfig.order ?? [];
for (const division of divisionOrder) {
  if (!divisionKeys.has(upper(division))) {
    fail(`Division order references undefined division ${division}`);
  }
}
for (const divisionKey of divisionKeys) {
  if (!divisionOrder.some((value) => upper(value) === divisionKey)) {
    warn(`Configured division ${divisionKey} is not present in divisions.order`);
  }
}

const players = Object.entries(playersSnapshot.players ?? {});
if (players.length === 0) fail('players.json contains no players');

collectDuplicates(players.map(([key, player]) => [key, player.accountId]), 'player accountId');
collectDuplicates(players.map(([key, player]) => [key, player.tmid]), 'TMID', { caseInsensitive: true });
collectDuplicates(players.map(([key, player]) => [key, player.discordId]), 'Discord ID');

let rosteredPlayers = 0;
let activeRosterSlots = 0;
for (const [accountKey, player] of players) {
  const accountId = clean(player.accountId);
  const tmid = clean(player.tmid);
  const discordId = clean(player.discordId);
  const division = upper(player.division);
  const team = clean(player.team);
  const rosterSlot = clean(player.rosterSlot);
  const rostered = player.rostered === true;
  const activeRosterPlayer = rostered && Boolean(rosterSlot);

  if (!accountId) fail(`Player record ${accountKey} is missing accountId`);
  else if (accountId !== accountKey) {
    fail(`Player record key ${accountKey} does not match embedded accountId ${accountId}`);
  }
  if (!tmid) fail(`Player ${accountKey} is missing TMID`);
  if (division && !divisionKeys.has(division)) {
    fail(`Player ${accountKey} references unknown division ${division}`);
  }

  if (rostered) {
    rosteredPlayers += 1;
    if (!discordId) fail(`Rostered player ${accountKey} is missing Discord ID`);
    if (!division) fail(`Rostered player ${accountKey} is missing division`);
  }

  if (activeRosterPlayer) {
    activeRosterSlots += 1;
    if (!team || upper(team) === 'FA') fail(`Active roster player ${accountKey} does not have a roster team`);
    if (team && upper(team) !== 'FA' && !teamAliases.has(upper(team))) {
      fail(`Active roster player ${accountKey} references unresolved team ${JSON.stringify(team)}`);
    }
  } else if (rostered) {
    // Some league snapshots retain non-playing staff/status records as rostered without
    // assigning a competitive roster slot. Preserve them, but make the exception visible.
    warn(
      `Rostered non-playing record ${accountKey} has no rosterSlot (team=${JSON.stringify(team || '')})`,
    );
  }
}
if (rosteredPlayers === 0) fail('players.json contains no rostered players');
if (activeRosterSlots === 0) fail('players.json contains no active roster-slot players');

const clubTeams = clubTagsSnapshot.teams ?? {};
const clubTeamByName = new Map(
  Object.entries(clubTeams).map(([name, club]) => [upper(club.team || name), club]),
);

if (!clean(clubTagsSnapshot.defaultClub?.clubId)) {
  fail('club-tags.json defaultClub is missing clubId');
}

for (const [teamKey, team] of Object.entries(configuredTeams)) {
  const club = clubTeamByName.get(upper(team.displayName));
  if (!club) {
    fail(`Configured team ${teamKey} (${team.displayName}) has no club-tags.json entry`);
    continue;
  }
  if (!clean(club.clubId)) fail(`Club tag entry for ${team.displayName} is missing clubId`);
  if (upper(club.normalizedTag) !== upper(team.clubTag)) {
    fail(
      `Club tag mismatch for ${team.displayName}: config=${team.clubTag}, backend=${club.normalizedTag}`,
    );
  }
}

const maps = Object.entries(mapsSnapshot.maps ?? {});
if (maps.length === 0) fail('maps.json contains no maps');
collectDuplicates(maps.map(([uid, map]) => [uid, map.mapId]), 'mapId');

const coveredDivisions = new Set();
for (const [mapUid, map] of maps) {
  if (!clean(mapUid)) fail('maps.json contains an empty map UID key');
  if (!clean(map.mapId)) fail(`Map ${mapUid} is missing mapId`);
  if (!clean(map.name)) fail(`Map ${mapUid} is missing name`);
  const groups = Array.isArray(map.groups) ? map.groups : [];
  if (groups.length === 0) warn(`Map ${mapUid} (${map.name}) has no division groups`);

  for (const rawGroup of groups) {
    const parts = upper(rawGroup).split('/').map((part) => part.trim()).filter(Boolean);
    if (parts.length === 0) {
      fail(`Map ${mapUid} has an empty group value`);
      continue;
    }
    for (const part of parts) {
      if (!divisionKeys.has(part)) {
        fail(`Map ${mapUid} references unknown division/group component ${part}`);
      } else {
        coveredDivisions.add(part);
      }
    }
  }
}

for (const divisionKey of divisionKeys) {
  if (!coveredDivisions.has(divisionKey)) {
    fail(`No map in maps.json covers configured division ${divisionKey}`);
  }
}

const mapRecordsPath = path.join(dataDir, 'map-records.json');
try {
  const stat = await fs.stat(mapRecordsPath);
  if (stat.size === 0) fail('map-records.json exists but is empty');
} catch {
  fail('map-records.json is missing');
}

console.log(`S3 data validation for ${leagueId}`);
console.log(`- configured teams: ${Object.keys(configuredTeams).length}`);
console.log(`- configured divisions: ${divisionKeys.size}`);
console.log(`- players: ${players.length} (${rosteredPlayers} rostered, ${activeRosterSlots} active roster slots)`);
console.log(`- maps: ${maps.length}`);

if (warnings.length > 0) {
  console.warn(`Warnings (${warnings.length}):`);
  for (const warning of warnings) console.warn(`- ${warning}`);
}

if (failures.length > 0) {
  console.error(`Failures (${failures.length}):`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log('League data validation passed.');
}
