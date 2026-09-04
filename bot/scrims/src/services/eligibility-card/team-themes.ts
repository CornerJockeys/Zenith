import { TM_LEAGUE_CONFIG } from '../../generated/league-config.generated.js';

export interface EligibilityCardTeamTheme {
  key: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  logoFile: string;
}

const THEMES: Record<string, EligibilityCardTeamTheme> = {};

for (const [teamKey, team] of Object.entries(TM_LEAGUE_CONFIG.teams.teams)) {
  THEMES[teamKey.toLowerCase()] = {
    key: teamKey.toLowerCase(),
    name: team.displayName,
    primary: team.colors.homePrimary,
    secondary: team.colors.homeSecondary,
    accent: team.colors.cardAccent,
    logoFile: team.logoFile,
  };
}

const fallback = TM_LEAGUE_CONFIG.teams.fallback;
const FALLBACK: EligibilityCardTeamTheme = {
  key: 'unknown',
  name: fallback.displayName,
  primary: fallback.colors.homePrimary,
  secondary: fallback.colors.homeSecondary,
  accent: fallback.colors.cardAccent,
  logoFile: fallback.logoFile ?? 'Unknown.png',
};

export function getEligibilityCardTeamTheme(teamKey: string): EligibilityCardTeamTheme {
  return THEMES[teamKey.toLowerCase()] ?? FALLBACK;
}

export const ELIGIBILITY_CARD_TEAM_THEMES = THEMES;
