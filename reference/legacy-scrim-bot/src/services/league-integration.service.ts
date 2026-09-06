import { config } from '../config.js';
import type { League } from '../types.js';
import type {
  LeagueIntegrationAccountLinkResult,
  LeagueIntegrationAdapter,
  LeagueIntegrationDbClient,
  LeagueIntegrationMatchLink,
  LeagueIntegrationPlayerProfile,
  LeagueScheduledMatchOptions,
} from '../integrations/league-integration.types.js';
import { mleSprocketAdapter } from '../integrations/mle/mle-sprocket.adapter.js';
import { logger } from '../utils/logger.js';

export class LeagueIntegrationService {
  private getAdapter(): LeagueIntegrationAdapter | null {
    if (config.leagueIntegration.mode === 'disabled') return null;

    switch (config.leagueIntegration.provider) {
      case 'mle-sprocket':
        return mleSprocketAdapter;
      case 'none':
        return null;
      default:
        throw new Error(
          `Unsupported league integration provider: ${config.leagueIntegration.provider}`,
        );
    }
  }

  get providerId(): string | null {
    return this.getAdapter()?.id ?? null;
  }

  get enabled(): boolean {
    return this.getAdapter() !== null;
  }

  async resolvePlayerByDiscordId(
    discordId: string,
  ): Promise<LeagueIntegrationPlayerProfile | null> {
    return this.withReadIntegration(
      'player_by_discord',
      (adapter) => adapter.resolvePlayerByDiscordId(discordId),
      { discordId },
    );
  }

  async resolvePlayerByPlatformAccountId(
    platformAccountId: string,
  ): Promise<LeagueIntegrationPlayerProfile | null> {
    return this.withReadIntegration(
      'player_by_platform_account',
      (adapter) => adapter.resolvePlayerByPlatformAccountId(platformAccountId),
      { platformAccountId },
    );
  }

  async resolveLocalPlayerIdByPlatformAccountId(
    client: LeagueIntegrationDbClient,
    platformAccountId: string,
  ): Promise<number | null> {
    return this.withReadIntegration(
      'local_player_by_platform_account',
      (adapter) => adapter.resolveLocalPlayerIdByPlatformAccountId(client, platformAccountId),
      { platformAccountId },
    );
  }

  async linkPlatformAccount(
    discordId: string,
    platform: string,
    accountId: string,
  ): Promise<LeagueIntegrationAccountLinkResult | null> {
    return this.withIntegration(
      'platform_account_link',
      async (adapter) => {
        if (!adapter.linkPlatformAccount) return null;
        return adapter.linkPlatformAccount(discordId, platform, accountId);
      },
      { discordId, platform },
    );
  }

  async createQueueMatchLink(
    client: LeagueIntegrationDbClient,
    league: League,
    submissionId: string,
  ): Promise<LeagueIntegrationMatchLink | null> {
    return this.withTransactionalIntegration(
      client,
      'queue_match',
      (adapter) => adapter.createQueueMatchLink(client, league, submissionId),
      { league, submissionId },
    );
  }

  async createScheduledMatchLink(
    client: LeagueIntegrationDbClient,
    league: League,
    submissionId: string,
    options: LeagueScheduledMatchOptions,
  ): Promise<LeagueIntegrationMatchLink | null> {
    return this.withTransactionalIntegration(
      client,
      'scheduled_match',
      (adapter) => adapter.createScheduledMatchLink(client, league, submissionId, options),
      { league, submissionId },
    );
  }

  async awardEligibilityPoints(
    client: LeagueIntegrationDbClient,
    scrimId: number,
    matchParentId: number | null,
    points: number,
  ): Promise<void> {
    await this.withTransactionalIntegration(
      client,
      'eligibility_award',
      (adapter) => adapter.awardEligibilityPoints(client, scrimId, matchParentId, points),
      { scrimId, matchParentId, points },
    );
  }

  private async withReadIntegration<T>(
    operation: string,
    action: (adapter: LeagueIntegrationAdapter) => Promise<T>,
    context: Record<string, unknown>,
  ): Promise<T | null> {
    return this.withIntegration(operation, action, context);
  }

  private async withIntegration<T>(
    operation: string,
    action: (adapter: LeagueIntegrationAdapter) => Promise<T | null>,
    context: Record<string, unknown>,
  ): Promise<T | null> {
    const adapter = this.getAdapter();
    if (!adapter) return null;

    try {
      return await action(adapter);
    } catch (error) {
      if (config.leagueIntegration.mode === 'required') throw error;

      logger.warn('League integration operation unavailable; continuing with fallback behavior', {
        provider: adapter.id,
        operation,
        ...context,
        error,
      });
      return null;
    }
  }

  private async withTransactionalIntegration<T>(
    client: LeagueIntegrationDbClient,
    operation: string,
    action: (adapter: LeagueIntegrationAdapter) => Promise<T>,
    context: Record<string, unknown>,
  ): Promise<T | null> {
    const adapter = this.getAdapter();
    if (!adapter) return null;

    const savepoint = `league_integration_${operation}`;
    await client.query(`SAVEPOINT ${savepoint}`);

    try {
      const result = await action(adapter);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      return result;
    } catch (error) {
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);

      if (config.leagueIntegration.mode === 'required') {
        throw error;
      }

      logger.warn('League integration unavailable; continuing with standalone TM League state', {
        provider: adapter.id,
        operation,
        ...context,
        error,
      });
      return null;
    }
  }
}

export const leagueIntegrationService = new LeagueIntegrationService();
