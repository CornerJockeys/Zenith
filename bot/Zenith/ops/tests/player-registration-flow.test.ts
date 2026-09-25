import { describe, expect, it, vi } from 'vitest';
import { commandDefinitions } from '../src/discord/commands.js';
import { PlayerInteractionHandler } from '../src/discord/player-interaction-handler.js';
import type { PlayerRegistrationEvents } from '../src/discord/player-registration-audit.js';
import type {
  PlayerRecord,
  PlayerRegistryApi,
} from '../src/integrations/player-registry-api.js';

const invoker = {
  id: '111111111111111111',
  username: 'Invoker',
  globalName: 'Invoker Display',
};

const playerRecord: PlayerRecord = {
  tmid: 'TM1',
  tmidNumber: 1,
  discordName: 'Invoker Display',
  discordId: invoker.id,
  tmName: 'Trackmania Driver',
  tmioLink: 'https://trackmania.io/#/player/585f60a0-137d-4be0-927c-fb93eff77391',
  accountId: '585f60a0-137d-4be0-927c-fb93eff77391',
  tmAccountId: '585f60a0-137d-4be0-927c-fb93eff77391',
  createdAt: 1,
  updatedAt: 1,
};

function interaction(options: {
  group?: 'register' | 'nickname' | null;
  subcommand: 'self' | 'show';
  tmio?: string;
}) {
  let reply = '';
  return {
    mock: {
      commandName: 'player',
      user: invoker,
      options: {
        getSubcommandGroup: () => options.group ?? null,
        getSubcommand: () => options.subcommand,
        getString: (name: string, required?: boolean) => {
          const value = name === 'tmio' ? options.tmio ?? null : null;
          if (required && value == null) throw new Error(`${name} is required`);
          return value;
        },
        getUser: () => null,
        getInteger: () => null,
      },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async (message: string) => {
        reply = message;
        return undefined;
      }),
    },
    reply: () => reply,
  };
}

function registry(overrides: Partial<PlayerRegistryApi> = {}) {
  return {
    register: vi.fn(async () => ({ created: true, player: playerRecord })),
    getByDiscordId: vi.fn(async () => playerRecord),
    getByTmid: vi.fn(async () => playerRecord),
    ...overrides,
  } as unknown as PlayerRegistryApi;
}

function events() {
  return {
    onRegistered: vi.fn(async () => ({
      posted: true,
      memberPresent: true,
      roleUpdated: true,
      nicknameUpdated: true,
    })),
    onUnregistered: vi.fn(),
    syncNickname: vi.fn(async () => ({
      memberPresent: true,
      nicknameUpdated: true,
      nickname: playerRecord.tmName,
    })),
    status: vi.fn(async () => ({
      leagueGuildAvailable: true,
      logChannelAvailable: true,
      registeredRoleAvailable: true,
      staffGuildAvailable: true,
      managerRolesAvailable: 2,
      managerRolesConfigured: 2,
      canManageRoles: true,
      canManageNicknames: true,
      registeredRoleManageable: true,
    })),
  } as unknown as PlayerRegistrationEvents;
}

describe('public player slash command surface', () => {
  it('registers only public player actions with Discord', () => {
    const playerCommand = commandDefinitions[0] as any;
    const names = playerCommand.options.map((option: any) => option.name);
    expect(names).toEqual(['register', 'nickname', 'show']);

    const register = playerCommand.options.find((option: any) => option.name === 'register');
    const nickname = playerCommand.options.find((option: any) => option.name === 'nickname');
    expect(register.options.map((option: any) => option.name)).toEqual(['self']);
    expect(nickname.options.map((option: any) => option.name)).toEqual(['self']);
    expect(playerCommand.options.some((option: any) => option.name === 'unregister')).toBe(false);
    expect(playerCommand.options.some((option: any) => option.name === 'tmid')).toBe(false);
  });

  it('keeps self registration public and posts the normal registration event', async () => {
    const api = registry();
    const audit = events();
    const handler = new PlayerInteractionHandler(api, {
      isManager: vi.fn(async () => false),
      registrationEvents: audit,
    });
    const test = interaction({
      group: 'register',
      subcommand: 'self',
      tmio: playerRecord.tmioLink,
    });

    await handler.handle(test.mock as never);

    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: invoker.id,
      discordName: invoker.globalName,
      tmioLink: playerRecord.tmioLink,
    });
    expect(audit.onRegistered).toHaveBeenCalledWith(playerRecord, invoker.id, true);
    expect(test.reply()).toContain('Player registered');
  });

  it('keeps self nickname refresh public', async () => {
    const refreshed = { ...playerRecord, tmName: 'Fresh TM Name' };
    const api = registry({
      register: vi.fn(async () => ({ created: false, player: refreshed })),
    });
    const audit = events();
    (audit.syncNickname as any).mockResolvedValue({
      memberPresent: true,
      nicknameUpdated: true,
      nickname: refreshed.tmName,
    });
    const handler = new PlayerInteractionHandler(api, {
      isManager: vi.fn(async () => false),
      registrationEvents: audit,
    });
    const test = interaction({ group: 'nickname', subcommand: 'self' });

    await handler.handle(test.mock as never);

    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: invoker.id,
      discordName: invoker.globalName,
      tmioLink: playerRecord.tmioLink,
    });
    expect(audit.syncNickname).toHaveBeenCalledWith(refreshed);
    expect(test.reply()).toContain('Fresh TM Name');
  });
});
