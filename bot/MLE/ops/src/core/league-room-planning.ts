export type CompetitionStage = "regular" | "playoffs";

export type LeagueRoomPlanStatus =
  | "planned"
  | "reviewed"
  | "provisioning"
  | "ready"
  | "active"
  | "completed"
  | "deactivated"
  | "failed"
  | "fallback";

export interface LeagueMatchDescriptor {
  matchId: string;
  leagueId: string;
  stage: CompetitionStage;
  roundKey: string;
  divisionKey?: string;
  homeTeamKey: string;
  awayTeamKey: string;
  mapKeys: string[];
}

export interface LeagueRoomNamingPolicy {
  maxLength: number;
  separator: string;
  versusToken: string;
  includeDivision: boolean;
  includeRound: boolean;
  allowedRoundKeys?: readonly string[];
}

export interface LeagueRoomPlanningPolicy {
  provider: "nadeo-club";
  clubId: number;
  naming: LeagueRoomNamingPolicy;
}

export interface LeagueRoomPlan {
  planId: string;
  matchId: string;
  leagueId: string;
  stage: CompetitionStage;
  roundKey: string;
  divisionKey?: string;
  homeTeamKey: string;
  awayTeamKey: string;
  roomName: string;
  mapKeys: string[];
  provider: "nadeo-club";
  clubId: number;
  status: LeagueRoomPlanStatus;
}

export interface LeagueRoomPlanReview {
  plans: LeagueRoomPlan[];
  errors: string[];
  warnings: string[];
}
