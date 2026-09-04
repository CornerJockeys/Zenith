import { describe, expect, it, vi } from 'vitest';
import { leagueConfigService } from '../services/league-config.service.js';
import {
  addScheduledPlayerOptions,
  configuredLeagueChoices,
  configuredLeagueOrAllChoices,
  getScheduledPlayerDiscordIds,
  scheduledPlayerCount,
} from './admin-command-config.js';

describe('admin command configuration', () => {
  it('derives league choices from league configuration', () => {
    const leagues = leagueConfigService.getConfiguredLeagues();

    expect(configuredLeagueChoices).toEqual(
      leagues.map((league) => ({ name: league, value: league })),
    );
    expect(configuredLeagueOrAllChoices).toEqual([
      { name: 'All', value: 'All' },
      ...leagues.map((league) => ({ name: league, value: league })),
    ]);
  });

  it('adds the configured number of scheduled player options', () => {
    const names: string[] = [];
    const subcommand = {
      addUserOption: vi.fn((configure) => {
        const option = {
          setName: vi.fn((name: string) => {
            names.push(name);
            return option;
          }),
          setDescription: vi.fn(() => option),
          setRequired: vi.fn(() => option),
        };
        configure(option);
        return subcommand;
      }),
    } as any;

    addScheduledPlayerOptions(subcommand);

    expect(names).toEqual(
      Array.from({ length: scheduledPlayerCount }, (_, index) => `p${index + 1}`),
    );
    expect(subcommand.addUserOption).toHaveBeenCalledTimes(scheduledPlayerCount);
  });

  it('reads scheduled player ids using the configured player count', () => {
    const getUser = vi.fn((name: string) => ({ id: `discord-${name}` }));
    const interaction = { options: { getUser } } as any;

    expect(getScheduledPlayerDiscordIds(interaction)).toEqual(
      Array.from({ length: scheduledPlayerCount }, (_, index) => `discord-p${index + 1}`),
    );
    expect(getUser).toHaveBeenCalledTimes(scheduledPlayerCount);
  });
});
