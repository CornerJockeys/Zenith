import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  leagueIntegrationService: {
    linkPlatformAccount: vi.fn(),
  },
}));

vi.mock('../services/league-integration.service.js', () => ({
  leagueIntegrationService: mocks.leagueIntegrationService,
}));

vi.mock('../utils/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { execute } from './link-tm.js';

describe('/link-tm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function createInteraction() {
    return {
      user: { id: 'discord-1' },
      options: {
        getString: vi.fn((name: string) => {
          if (name === 'platform') return 'STEAM';
          if (name === 'account-id') return 'trackmania-account-1';
          return null;
        }),
      },
      reply: vi.fn().mockResolvedValue(undefined),
    } as any;
  }

  it('routes platform linking through the configured league integration', async () => {
    mocks.leagueIntegrationService.linkPlatformAccount.mockResolvedValue({
      provider: 'test-provider',
      success: true,
      message: 'linked',
    });
    const interaction = createInteraction();

    await execute(interaction);

    expect(mocks.leagueIntegrationService.linkPlatformAccount).toHaveBeenCalledWith(
      'discord-1',
      'STEAM',
      'trackmania-account-1',
    );
    expect(interaction.reply).toHaveBeenCalledWith({
      content: '✅ Linked your STEAM account ID to `trackmania-account-1`.',
      ephemeral: true,
    });
  });

  it('reports when the selected league integration does not support account linking', async () => {
    mocks.leagueIntegrationService.linkPlatformAccount.mockResolvedValue(null);
    const interaction = createInteraction();

    await execute(interaction);

    expect(interaction.reply).toHaveBeenCalledWith({
      content:
        'Account linking is not available for the configured league integration. Contact a league admin if this league requires an external account link.',
      ephemeral: true,
    });
  });
});
