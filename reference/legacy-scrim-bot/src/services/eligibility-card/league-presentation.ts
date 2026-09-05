import { TM_LEAGUE_CONFIG } from '../../generated/league-config.generated.js';

export const ELIGIBILITY_CARD_BRAND_TEXT = TM_LEAGUE_CONFIG.branding.fallbackText;
export const ELIGIBILITY_CARD_FOOTER_TEXT = `${TM_LEAGUE_CONFIG.branding.fallbackText} ELIGIBILITY CARD`;

export function getEligibilityCardDivisionColor(divisionName: string): string {
  const key = divisionName.trim().toUpperCase();

  for (const division of Object.values(TM_LEAGUE_CONFIG.divisions.divisions)) {
    if (division.aliases.some((alias) => alias === key)) return division.color;
  }

  return TM_LEAGUE_CONFIG.divisions.fallbackColor;
}
