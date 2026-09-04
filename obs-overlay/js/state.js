(() => {
  const config = window.TM_LEAGUE_CONFIG;
  if (!config?.league || !config?.teams || !config?.divisions || !config?.branding) {
    throw new Error('OBS league configuration is missing or invalid. Run scripts/sync-league-config.mjs.');
  }

  const assetNamespace = config.league.assetNamespace || config.league.id;
  const teamEntries = config.teams.teams || {};
  const teams = {};

  Object.entries(teamEntries).forEach(([key, team]) => {
    const colors = team.colors || {};
    teams[key] = {
      name: key,
      displayName: team.displayName || key,
      tag: team.clubTag || '',
      primary: colors.homePrimary || '#30343a',
      secondary: colors.homeSecondary || '#dfe4ea',
      accent: colors.alternateSecondary || colors.cardAccent || '#87909b',
      logo: team.logoFile ? `../prod-plugin/assets/teams/${assetNamespace}/${team.logoFile}` : '',
      wordmark: '',
    };
  });

  window.TM_LEAGUE_TEAMS = Object.freeze(teams);

  const divisionColors = {};
  Object.entries(config.divisions.divisions || {}).forEach(([key, division]) => {
    divisionColors[key] = division.color || config.divisions.fallbackColor || '#30343a';
  });
  window.TM_LEAGUE_DIVISIONS = Object.freeze(divisionColors);

  const teamKeys = Object.keys(teams);
  const preferredTeamA = config.league.presentation?.demoTeamA;
  const preferredTeamB = config.league.presentation?.demoTeamB;
  const teamA = teams[preferredTeamA] ? preferredTeamA : (teamKeys[0] || 'UNKNOWN');
  let teamB = teams[preferredTeamB] ? preferredTeamB : (teamKeys[1] || teamA);
  if (teamB === teamA && teamKeys.length > 1) {
    teamB = teamKeys.find((key) => key !== teamA) || teamB;
  }

  const divisionKeys = Object.keys(divisionColors);
  const preferredDivision = config.league.presentation?.demoDivision;
  const division = divisionColors[preferredDivision] ? preferredDivision : (divisionKeys[0] || '');

  const configuredDemoMaps = config.league.presentation?.demoMaps;
  const demoMaps = Array.isArray(configuredDemoMaps) && configuredDemoMaps.length > 0
    ? configuredDemoMaps.map((mapName) => String(mapName)).filter(Boolean)
    : ['MAP'];
  window.TM_LEAGUE_DEMO_MAPS = Object.freeze(demoMaps);

  window.TM_LEAGUE_DEMO_STATE = {
    colorMode: 'team',
    visibility: { banner: true, ranking: true, records: true },
    layout: {
      banner: { x: 360, y: 28 },
      records: { x: 34, y: 202 },
      ranking: { x: 34, y: 296 },
    },
    division,
    matchLabel: 'M1',
    mapName: demoMaps[0],
    round: 3,
    teamA: { key: teamA, mapScore: 1, roundWins: 2 },
    teamB: { key: teamB, mapScore: 0, roundWins: 1 },
    records: { world: '0:41.686', division: '0:43.247' },
    ranking: [
      { id: 'p1', name: 'PlayerOne',   team: teamA, timeText: '0:42.018', respawn: false, spectated: false },
      { id: 'p2', name: 'PlayerTwo',   team: teamB, timeText: '+0.147',   respawn: false, spectated: true  },
      { id: 'p3', name: 'PlayerThree', team: teamA, timeText: '+0.338',   respawn: false, spectated: false },
      { id: 'p4', name: 'PlayerFour',  team: teamB, timeText: '+0.511',   respawn: true,  spectated: false },
      { id: 'p5', name: 'PlayerFive',  team: teamA, timeText: '+0.822',   respawn: false, spectated: false },
      { id: 'p6', name: 'PlayerSix',   team: teamB, timeText: '+1.096',   respawn: false, spectated: false },
    ],
  };

  window.tmLeagueCloneState = function cloneState(value) {
    return JSON.parse(JSON.stringify(value));
  };
})();
