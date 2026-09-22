// Transitional generated placeholder for Zenith.
// Replace by running the canonical config sync once Zenith-specific bot inputs are defined.

type TeamPresentation = {
  displayName: string;
  colors: {
    homePrimary: string;
    homeSecondary: string;
    cardAccent: string;
  };
};

const teams: Record<string, TeamPresentation> = {};

export const TM_LEAGUE_CONFIG = {
  league: {
    schemaVersion: 1,
    id: 'Zenith',
    name: 'Zenith',
    game: 'Trackmania',
    assetNamespace: 'Zenith',
    files: {
      teams: 'teams.json',
      divisions: 'divisions.json',
      branding: 'branding.json',
    },
  },
  teams: {
    schemaVersion: 1,
    leagueId: 'Zenith',
    teams,
    fallback: {
      colors: {
        homePrimary: '#111111',
        homeSecondary: '#eeeeee',
        cardAccent: '#888888',
      },
    },
  },
  divisions: {
    schemaVersion: 1,
    leagueId: 'Zenith',
    order: [] as string[],
    divisions: {} as Record<string, { displayName: string }>,
  },
  branding: {
    schemaVersion: 1,
    leagueId: 'Zenith',
    fallbackText: 'ZENITH',
  },
} as const;
