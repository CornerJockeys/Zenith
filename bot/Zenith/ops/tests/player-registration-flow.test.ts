import { describe, expect, it, vi } from 'vitest';
import { PermissionsBitField } from 'discord.js';
import { commandDefinitions } from '../src/discord/commands.js';
import { PlayerInteractionHandler } from '../src/discord/player-interaction-handler.js';
import type { PlayerRegistrationEvents } from '../src/discord/player-registration-audit.js';
import type {
  PlayerRecord,
  PlayerRegistryApi,
} from '../src/integrations/player-registry-api.js';

const DEV_ROLE_ID = '333333333333333333';
const invoker = {
  id: '111111111111111111',
  username: 'Invoker',
  globalName: 'Invoker Display',
};
const otherUser = {
  id: '222222222222222222',
  username: 'Other',
  globalName: 'Other Display',
};
const playerRecord: PlayerRecord = {
  tmid: 'TM1',
  tmidNumber: 1,
  discordName: 'Other Display',
  discordId: otherUser.id,
  tmName: 'Trackmania Driver',
  tmioLink: 'https://trackmania.io/#/player/585f60a0-137d-4be0-927c-fb93eff77391',
  accountId: '585f60a0-137d-4be0-927c-fb93eff77391',
  tmAccountId: '585f60a0-137d-4be0-927c-fb93eff77391',
  createdAt: 1,
  updatedAt: 1,
};

function interaction(options: {
  group?: 'register' | 'unregister' | 'tmid' | null;
  subcommand: 'self' | 'other' | 'set-next' | 'show';
  selectedUser?: typeof otherUser | null;
  tmio?: string;
  tmid?: string;
  assignment?: 'next' | 'specific';
  tmidNumber?: number;
  nextTmidNumber?: number;
  manualDiscordId?: string;
  manualDiscordName?: string;
  administrator?: boolean;
  manageGuild?: boolean;
  roleIds?: string[];
}) {
  let reply = '';
  const getUser = vi.fn((name: string) =>
    name === 'user' ? options.selectedUser ?? null : null,
  );
  const getString = vi.fn((name: string, required?: boolean) => {
    const values: Record<string, string | null> = {
      tmio: options.tmio ?? null,
      tmid: options.tmid ?? null,
      tmid_assignment: options.assignment ?? null,
      discord_id: options.manualDiscordId ?? null,
      discord_name: options.manualDiscordName ?? null,
    };
    const value = values[name] ?? null;
    if (required && value == null) throw new Error(`${name} is required`);
    return value;
  });
  const permissionBits =
    (options.administrator ? PermissionsBitField.Flags.Administrator : 0n) |
    (options.manageGuild ? PermissionsBitField.Flags.ManageGuild : 0n);

  return {
    mock: {
      commandName: 'player',
      user: invoker,
      member: { roles: options.roleIds ?? [] },
      memberPermissions: new PermissionsBitField(permissionBits),
      options: {
        getSubcommandGroup: () => options.group ?? null,
        getSubcommand: () => options.subcommand,
        getString,
        getUser,
        getInteger: (name: string, required?: boolean) => {
          const value = name === 'number'
            ? options.nextTmidNumber ?? null
            : name === 'tmid_number'
              ? options.tmidNumber ?? null
              : null;
          if (required && value == null) throw new Error(`${name} is required`);
          return value;
        },
      },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async (message: string) => {
        reply = message;
        return undefined;
      }),
    },
    reply: () => reply,
    getUser,
    getString,
  };
}

function registry(overrides: Partial<PlayerRegistryApi> = {}) {
  return {
    register: vi.fn(async () => ({ created: true, player: playerRecord })),
    unregister: vi.fn(async () => ({
      deleted: true,
      player: playerRecord,
      nextTmidNumber: 1,
    })),
    setNextTmid: vi.fn(async (input: { nextTmidNumber: number }) => ({
      nextTmidNumber: input.nextTmidNumber,
    })),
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
    })),
    onUnregistered: vi.fn(async () => ({
      posted: true,
      memberPresent: true,
      roleUpdated: true,
    })),
  } satisfies PlayerRegistrationEvents;
}

function handler(api: PlayerRegistryApi, registrationEvents = events()) {
  return {
    handler: new PlayerInteractionHandler(api, {
      managerRoleIds: [DEV_ROLE_ID],
      registrationEvents,
    }),
    registrationEvents,
  };
}

describe('player command shape', () => {
  it('keeps self unregister free of unrelated fields', () => {
    const playerCommand = commandDefinitions[0] as any;
    const unregisterGroup = playerCommand.options.find((option: any) => option.name === 'unregister');
    const self = unregisterGroup.options.find((option: any) => option.name === 'self');
    const other = unregisterGroup.options.find((option: any) => option.name === 'other');
    expect(self.options ?? []).toEqual([]);
    expect(other.options.map((option: any) => option.name)).toEqual(['user', 'tmid']);
  });

  it('offers next or specific TMID only for other registration', () => {
    const playerCommand = commandDefinitions[0] as any;
    const registerGroup = playerCommand.options.find((option: any) => option.name === 'register');
    const self = registerGroup.options.find((option: any) => option.name === 'self');
    const other = registerGroup.options.find((option: any) => option.name === 'other');
    expect(self.options.map((option: any) => option.name)).toEqual(['tmio']);
    expect(other.options.map((option: any) => option.name)).toEqual([
      'tmio',
      'tmid_assignment',
      'user',
      'discord_id',
      'discord_name',
      'tmid_number',
    ]);
  });
});

describe('player registration permissions and TMIDs', () => {
  it('does not treat Manage Server as player-management authority', async () => {
    const api = registry();
    const { handler: subject } = handler(api);
    const test = interaction({
      group: 'register',
      subcommand: 'other',
      tmio: playerRecord.tmioLink,
      assignment: 'next',
      selectedUser: otherUser,
      manageGuild: true,
    });
    await subject.handle(test.mock as never);
    expect(api.register).not.toHaveBeenCalled();
    expect(test.reply()).toContain('Administrator permission or an approved Dev Team role');
  });

  it('lets a configured Dev Team role register another player with a specific TMID', async () => {
    const api = registry();
    const audit = events();
    const { handler: subject } = handler(api, audit);
    const test = interaction({
      group: 'register',
      subcommand: 'other',
      tmio: playerRecord.tmioLink,
      assignment: 'specific',
      tmidNumber: 42,
      selectedUser: otherUser,
      roleIds: [DEV_ROLE_ID],
    });
    await subject.handle(test.mock as never);
    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: otherUser.id,
      discordName: otherUser.globalName,
      tmioLink: playerRecord.tmioLink,
      tmidNumber: 42,
    });
    expect(audit.onRegistered).toHaveBeenCalledWith(playerRecord, invoker.id, true);
  });

  it('uses sequence assignment when Next TMID is selected', async () => {
    const api = registry();
    const { handler: subject } = handler(api);
    const test = interaction({
      group: 'register',
      subcommand: 'other',
      tmio: playerRecord.tmioLink,
      assignment: 'next',
      selectedUser: otherUser,
      administrator: true,
    });
    await subject.handle(test.mock as never);
    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: otherUser.id,
      discordName: otherUser.globalName,
      tmioLink: playerRecord.tmioLink,
    });
  });

  it('blocks ordinary players from unregistering themselves', async () => {
    const api = registry();
    const { handler: subject } = handler(api);
    const test = interaction({ group: 'unregister', subcommand: 'self' });
    await subject.handle(test.mock as never);
    expect(api.unregister).not.toHaveBeenCalled();
    expect(test.reply()).toContain('Administrator permission or an approved Dev Team role');
  });

  it('lets a manager unregister and emits a public audit event', async () => {
    const api = registry();
    const audit = events();
    const { handler: subject } = handler(api, audit);
    const test = interaction({
      group: 'unregister',
      subcommand: 'other',
      selectedUser: otherUser,
      administrator: true,
    });
    await subject.handle(test.mock as never);
    expect(api.unregister).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      tmid: playerRecord.tmid,
    });
    expect(audit.onUnregistered).toHaveBeenCalledWith(playerRecord, invoker.id);
    expect(test.reply()).toContain('public unregistration record was posted');
  });
});
