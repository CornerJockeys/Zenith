// Transitional generated placeholder for Zenith.
// No Zenith scrim map pool is commissioned yet.

type ScrimMapDefinition = {
  key: string;
  displayName: string;
  active: boolean;
  variants: Record<string, { uid: string; name: string }>;
};

export const TM_SCRIM_MAPS = {
  schemaVersion: 1,
  leagueId: 'Zenith',
  policy: {
    historyDays: 0,
    candidateFraction: 0,
    minCandidatePoolSize: 0,
  },
  queueVariants: {} as Record<string, string>,
  maps: [] as ScrimMapDefinition[],
} as const;
