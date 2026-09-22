import type { LeaguePlayerProfile } from '../core/player-profile.js';
import type { EligibilityCardData } from '../community-card/types.js';
import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';

const STAFF_ROLES = new Set(['GM', 'AGM', 'CAPT']);

function normalizeKey(value: string | null): string {
  const normalized = value?.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') ?? '';
  return normalized.replace(/^-+|-+$/g, '') || 'unknown';
}

function resolveTeamKey(team: string | null): string {
  const normalized = team?.trim().toLowerCase() ?? '';
  for (const [teamKey, config] of Object.entries(TM_LEAGUE_CONFIG.teams.teams)) {
    if (teamKey.toLowerCase() === normalized || config.displayName.toLowerCase() === normalized) {
      return teamKey.toLowerCase();
    }
  }
  return normalizeKey(team);
}

function numberAttribute(profile: LeaguePlayerProfile, key: string): number | null {
  const value = profile.attributes[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringAttribute(profile: LeaguePlayerProfile, key: string): string | null {
  const value = profile.attributes[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeMleStaffRole(value: string | null): string | null {
  if (!value) return null;

  const normalized = value.trim().toUpperCase();
  if (STAFF_ROLES.has(normalized)) return normalized;

  // MLE roster exports use division-qualified captain labels such as
  // "AL Captain", "CL Captain", and "ML Captain". The card presents all
  // competitive captain variants with the shared CAPT badge.
  if (normalized === 'CAPTAIN' || normalized.endsWith(' CAPTAIN')) return 'CAPT';

  return null;
}

export function buildMleEligibilityCard(
  profile: LeaguePlayerProfile,
  eligibilityPoints: number,
): EligibilityCardData {
  const requiredPoints = TM_SCRIM_RULES.eligibility.requiredPoints;
  const teamKey = resolveTeamKey(profile.team);
  const salary = numberAttribute(profile, 'salary');
  const staffRole = normalizeMleStaffRole(stringAttribute(profile, 'franchiseStaff'));
  const divisionKey = profile.division ? normalizeKey(profile.division) : null;
  const configuredCurrentSeason = TM_LEAGUE_CONFIG.league.season.current.trim() || null;
  const seasonEntry = stringAttribute(profile, 'seasonEntry') ?? configuredCurrentSeason;
  const seasonKey = seasonEntry ? normalizeKey(seasonEntry) : null;

  return {
    schemaVersion: 2,
    leagueId: TM_LEAGUE_CONFIG.league.id,
    playerId: profile.playerId,
    accountId: profile.accountId,
    leagueName: profile.leagueName,
    tmName: profile.tmName,
    team: profile.team,
    division: profile.division,
    status: eligibilityPoints >= requiredPoints ? 'Eligible' : 'Ineligible',
    eligibilityPoints: Math.max(0, Math.trunc(eligibilityPoints)),
    eligibilityPointsRequired: requiredPoints,
    eligibilityLabel: 'SCRIM PTS',
    seasonEntry,
    primaryMetric: salary === null ? null : { label: 'SALARY', value: salary },
    staffBadge: staffRole
      ? { value: staffRole, topLabel: 'FRANCHISE', bottomLabel: 'STAFF' }
      : null,
    teamFrameKey: teamKey,
    teamLogoKey: teamKey === 'unknown' ? null : teamKey,
    divisionStampKey: divisionKey,
    seasonStampKey: seasonKey,
    staffStampKey: staffRole?.toLowerCase() ?? null,
  };
}
