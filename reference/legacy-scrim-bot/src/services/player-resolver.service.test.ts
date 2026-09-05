import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Player } from '../types.js';
import { leagueApiService } from './league-api.service.js';
import { PlayerResolverService } from './player-resolver.service.js';
import { playerService } from './player.service.js';

vi.mock('./league-api.service.js');
vi.mock('./player.service.js');
vi.mock('../utils/logger.js');

describe('PlayerResolverService', () => {
  const integratedPlayer: Player = {
    id: 1,
    discord_id: '244688236167823361',
    discord_username: 'Ant',
    league: 'Academy',
    created_at: new Date(),
    updated_at: new Date(),
  };

  const leagueApiPlayer: Player = {
    ...integratedPlayer,
    id: 2,
    platform_account_ids: ['d7da5be8-5117-442a-a4fa-bd00f4dc4be9'],
  };

  const leagueApiProfile = {
    accountId: 'd7da5be8-5117-442a-a4fa-bd00f4dc4be9',
    tmid: 'T0001',
    leagueName: 'Ant',
    mleName: 'Ant',
    tmName: 'AntHill12',
    discordId: '244688236167823361',
    team: 'Jets',
    franchiseStaff: 'GM',
    rosterSlot: 'A',
    salary: 8.5,
    league: 'ACADEMY',
    division: 'AL',
    rostered: true,
  };

  let resolver: PlayerResolverService;

  beforeEach(() => {
    vi.clearAllMocks();
    resolver = new PlayerResolverService();
    vi.mocked(leagueApiService.deriveLeague).mockReturnValue('Academy');
  });

  it('uses the configured league integration first when Discord ID resolves there', async () => {
    vi.mocked(playerService.syncPlayerFromLeagueIntegration).mockResolvedValue(integratedPlayer);

    const result = await resolver.resolvePlayer('244688236167823361', 'Ant');

    expect(result).toEqual({ player: integratedPlayer, source: 'league-integration' });
    expect(playerService.syncPlayerFromLeagueIntegration).toHaveBeenCalledWith(
      '244688236167823361',
      'Ant',
    );
    expect(leagueApiService.getPlayerByDiscordId).not.toHaveBeenCalled();
  });

  it('falls back to the league API using the same Discord ID when the integration has no usable player', async () => {
    vi.mocked(playerService.syncPlayerFromLeagueIntegration).mockResolvedValue(null);
    vi.mocked(leagueApiService.getPlayerByDiscordId).mockResolvedValue(leagueApiProfile);
    vi.mocked(playerService.syncPlayerFromLeagueApi).mockResolvedValue(leagueApiPlayer);

    const result = await resolver.resolvePlayer('244688236167823361', 'Some Display Name');

    expect(result).toEqual({ player: leagueApiPlayer, source: 'league-api' });
    expect(leagueApiService.getPlayerByDiscordId).toHaveBeenCalledWith('244688236167823361');
    expect(playerService.syncPlayerFromLeagueApi).toHaveBeenCalledWith(
      '244688236167823361',
      'Some Display Name',
      leagueApiProfile.accountId,
      'Academy',
    );
  });

  it('falls back to the league API when the integration lookup errors', async () => {
    vi.mocked(playerService.syncPlayerFromLeagueIntegration).mockRejectedValue(
      new Error('integration unavailable'),
    );
    vi.mocked(leagueApiService.getPlayerByDiscordId).mockResolvedValue(leagueApiProfile);
    vi.mocked(playerService.syncPlayerFromLeagueApi).mockResolvedValue(leagueApiPlayer);

    const result = await resolver.resolvePlayer('244688236167823361', 'Ant');

    expect(result?.source).toBe('league-api');
    expect(leagueApiService.getPlayerByDiscordId).toHaveBeenCalledWith('244688236167823361');
  });

  it('trims Discord ID before either identity source sees it', async () => {
    vi.mocked(playerService.syncPlayerFromLeagueIntegration).mockResolvedValue(null);
    vi.mocked(leagueApiService.getPlayerByDiscordId).mockResolvedValue(leagueApiProfile);
    vi.mocked(playerService.syncPlayerFromLeagueApi).mockResolvedValue(leagueApiPlayer);

    await resolver.resolvePlayer('  244688236167823361  ', 'Ant');

    expect(playerService.syncPlayerFromLeagueIntegration).toHaveBeenCalledWith(
      '244688236167823361',
      'Ant',
    );
    expect(leagueApiService.getPlayerByDiscordId).toHaveBeenCalledWith('244688236167823361');
  });

  it('never attempts a username-only lookup when Discord ID is empty', async () => {
    const result = await resolver.resolvePlayer('   ', 'Ant');

    expect(result).toBeNull();
    expect(playerService.syncPlayerFromLeagueIntegration).not.toHaveBeenCalled();
    expect(leagueApiService.getPlayerByDiscordId).not.toHaveBeenCalled();
  });

  it('returns null when neither source resolves the Discord ID', async () => {
    vi.mocked(playerService.syncPlayerFromLeagueIntegration).mockResolvedValue(null);
    vi.mocked(leagueApiService.getPlayerByDiscordId).mockResolvedValue(null);

    const result = await resolver.resolvePlayer('999999999999999999', 'Unknown');

    expect(result).toBeNull();
  });
});
