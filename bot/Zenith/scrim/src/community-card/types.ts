export interface CardPrimaryMetric {
  label: string;
  value: string | number;
}

export interface CardStaffBadge {
  value: string;
  topLabel?: string | null;
  bottomLabel?: string | null;
}

export interface EligibilityCardData {
  schemaVersion: 2;
  leagueId: string;
  playerId: string;
  accountId: string | null;
  leagueName: string;
  tmName: string;
  team: string | null;
  division: string | null;
  status: string;
  eligibilityPoints: number;
  eligibilityPointsRequired: number;
  eligibilityLabel: string;
  seasonEntry: string | null;
  primaryMetric: CardPrimaryMetric | null;
  staffBadge: CardStaffBadge | null;
  teamFrameKey: string;
  teamLogoKey: string | null;
  divisionStampKey: string | null;
  seasonStampKey: string | null;
  staffStampKey: string | null;
}

export interface EligibilityCardRenderOptions {
  avatar?: Buffer | null;
}
