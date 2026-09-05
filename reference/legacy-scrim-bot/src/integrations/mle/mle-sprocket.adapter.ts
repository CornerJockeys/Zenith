import type { League } from '../../types.js';
import { tableName } from '../../db/index.js';
import { fixtureService } from './fixture.service.js';
import { sprocketService, type SprocketTrackmaniaProfile } from './sprocket.service.js';
import { executePlatformLink, parseLinkTmInput } from './link-tm.service.js';
import type {
  LeagueIntegrationAccountLinkResult,
  LeagueIntegrationAdapter,
  LeagueIntegrationDbClient,
  LeagueIntegrationMatchLink,
  LeagueIntegrationPlayerProfile,
  LeagueScheduledMatchOptions,
} from '../league-integration.types.js';

/**
 * MLE-specific adapter for the existing Sprocket/MLEDB schema.
 *
 * Core bot services consume the generic LeagueIntegrationAdapter contract and do
 * not need to know about Sprocket skill groups, members, fixtures, or matches.
 */
export class MleSprocketAdapter implements LeagueIntegrationAdapter {
  readonly id = 'mle-sprocket';

  private normalizeProfile(
    profile: SprocketTrackmaniaProfile | null,
  ): LeagueIntegrationPlayerProfile | null {
    if (!profile) return null;

    const league = sprocketService.deriveLeague({
      code: profile.skill_group_code,
      description: profile.skill_group_name,
    });
    if (!league) return null;

    return {
      provider: this.id,
      providerPlayerId: profile.sprocket_player_id,
      providerMemberId: profile.member_id,
      discordId: profile.discord_id,
      league,
      platformAccountIds: profile.platform_accounts,
    };
  }

  async resolvePlayerByDiscordId(
    discordId: string,
  ): Promise<LeagueIntegrationPlayerProfile | null> {
    return this.normalizeProfile(await sprocketService.getTrackmaniaProfileByDiscordId(discordId));
  }

  async resolvePlayerByPlatformAccountId(
    platformAccountId: string,
  ): Promise<LeagueIntegrationPlayerProfile | null> {
    return this.normalizeProfile(
      await sprocketService.getTrackmaniaProfileByPlatformAccountId(platformAccountId),
    );
  }

  async resolveLocalPlayerIdByPlatformAccountId(
    client: LeagueIntegrationDbClient,
    platformAccountId: string,
  ): Promise<number | null> {
    const profile = await this.resolvePlayerByPlatformAccountId(platformAccountId);
    if (!profile?.providerPlayerId) return null;

    const result = await client.query<{ id: number }>(
      `SELECT id
       FROM ${tableName('players')}
       WHERE sprocket_player_id = $1
       LIMIT 2`,
      [profile.providerPlayerId],
    );

    if (result.rows.length > 1) {
      throw new Error(
        `Multiple local players are linked to MLE Sprocket player ${profile.providerPlayerId}`,
      );
    }

    return result.rows[0]?.id ?? null;
  }

  async createQueueMatchLink(
    client: LeagueIntegrationDbClient,
    league: League,
    submissionId: string,
  ): Promise<LeagueIntegrationMatchLink> {
    const match = await sprocketService.createMatchParentAndMatch(client, league, submissionId);
    return {
      provider: this.id,
      matchParentId: match.matchParentId,
      matchId: match.matchId,
      fixtureId: null,
    };
  }

  async createScheduledMatchLink(
    client: LeagueIntegrationDbClient,
    league: League,
    submissionId: string,
    options: LeagueScheduledMatchOptions,
  ): Promise<LeagueIntegrationMatchLink> {
    const fixture = options.fixtureId
      ? await fixtureService.resolveFixture(client, options.fixtureId, league)
      : options.homeFranchise && options.awayFranchise
        ? await fixtureService.getOrCreateTestFixture(client, {
            league,
            homeFranchise: options.homeFranchise,
            awayFranchise: options.awayFranchise,
            scheduleGroupId: options.scheduleGroupId,
            week: options.week,
          })
        : null;

    const match = await sprocketService.createMatchParentAndMatch(
      client,
      league,
      submissionId,
      fixture?.fixtureId,
    );

    return {
      provider: this.id,
      matchParentId: match.matchParentId,
      matchId: match.matchId,
      fixtureId: fixture?.fixtureId ?? null,
    };
  }

  async awardEligibilityPoints(
    client: LeagueIntegrationDbClient,
    scrimId: number,
    matchParentId: number | null,
    points: number,
  ): Promise<void> {
    if (!matchParentId) {
      throw new Error('MLE Sprocket eligibility award requires a match-parent link.');
    }

    const playerResult = await client.query<{ provider_player_id: number }>(
      `
      SELECT DISTINCT p.sprocket_player_id AS provider_player_id
      FROM ${tableName('scrim_players')} sp
      JOIN ${tableName('players')} p ON p.id = sp.player_id
      WHERE sp.scrim_id = $1
        AND p.sprocket_player_id IS NOT NULL
      `,
      [scrimId],
    );

    if (playerResult.rows.length === 0) {
      throw new Error('No MLE Sprocket player IDs were available for the eligibility award.');
    }

    for (const row of playerResult.rows) {
      await client.query(
        `
        INSERT INTO sprocket.eligibility_data ("points", "matchParentId", "playerId")
        VALUES ($1, $2, $3)
        ON CONFLICT ("matchParentId", "playerId") DO NOTHING
        `,
        [points, matchParentId, row.provider_player_id],
      );
    }
  }

  async linkPlatformAccount(
    discordId: string,
    platform: string,
    accountId: string,
  ): Promise<LeagueIntegrationAccountLinkResult> {
    const parsed = await parseLinkTmInput(discordId, platform, accountId);
    if ('error' in parsed && parsed.error) {
      return {
        provider: this.id,
        success: false,
        message: parsed.message,
      };
    }

    const result = await executePlatformLink(
      parsed.memberId,
      parsed.platformId,
      parsed.platformCode,
      accountId,
    );

    return {
      provider: this.id,
      success: result.success,
      message: result.success
        ? `Linked ${platform} account ${accountId}`
        : `Platform account ${accountId} is already linked`,
    };
  }
}

export const mleSprocketAdapter = new MleSprocketAdapter();
