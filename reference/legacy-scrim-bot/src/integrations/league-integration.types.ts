import type { QueryResult, QueryResultRow } from 'pg';
import type { League } from '../types.js';

export interface LeagueIntegrationPlayerProfile {
  provider: string;
  providerPlayerId: number | null;
  providerMemberId: number | null;
  discordId: string;
  league: League;
  platformAccountIds: string[];
}

export interface LeagueIntegrationMatchLink {
  provider: string;
  matchParentId: number | null;
  matchId: number | null;
  fixtureId: number | null;
}

export interface LeagueIntegrationAccountLinkResult {
  provider: string;
  success: boolean;
  message: string;
}

export interface LeagueScheduledMatchOptions {
  fixtureId?: number;
  homeFranchise?: string;
  awayFranchise?: string;
  scheduleGroupId?: number;
  week?: number;
}

export type LeagueIntegrationDbClient = {
  query: <T extends QueryResultRow = any>(
    text: string,
    params?: unknown[],
  ) => Promise<QueryResult<T>>;
};

export interface LeagueIntegrationAdapter {
  readonly id: string;

  resolvePlayerByDiscordId(discordId: string): Promise<LeagueIntegrationPlayerProfile | null>;

  resolvePlayerByPlatformAccountId(
    platformAccountId: string,
  ): Promise<LeagueIntegrationPlayerProfile | null>;

  resolveLocalPlayerIdByPlatformAccountId(
    client: LeagueIntegrationDbClient,
    platformAccountId: string,
  ): Promise<number | null>;

  createQueueMatchLink(
    client: LeagueIntegrationDbClient,
    league: League,
    submissionId: string,
  ): Promise<LeagueIntegrationMatchLink>;

  createScheduledMatchLink(
    client: LeagueIntegrationDbClient,
    league: League,
    submissionId: string,
    options: LeagueScheduledMatchOptions,
  ): Promise<LeagueIntegrationMatchLink>;

  awardEligibilityPoints(
    client: LeagueIntegrationDbClient,
    scrimId: number,
    matchParentId: number | null,
    points: number,
  ): Promise<void>;

  linkPlatformAccount?(
    discordId: string,
    platform: string,
    accountId: string,
  ): Promise<LeagueIntegrationAccountLinkResult>;
}
