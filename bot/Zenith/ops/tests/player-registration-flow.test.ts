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
const selfRecord: PlayerRecord = {
  ...playerRecord,
  discordName: 'Invoker Display',
  discordId: invoker.id,
};

function interaction(options: {
  group?: 'register' | 'unregister' | 'nickname' | 'tmid' | null;
  subcommand: 'self' | 'other' | 'set-next' | 'show';
  selectedUser?: typeof otherUser | null;
  tmio?: string;
  tmid?: string;
  assignment?: 'next' | 'specific';
  tmidNumber?: number;
  nextTmidNumber?: number;
  manualDiscordId?: string;
  manualDiscordName?: string;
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

  return {
    mock: {
      commandName: 'player',
      user: invoker,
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
      nicknameUpdated: true,
    })),
    onUnregistered: vi.fn(async () => ({
      posted: true,
      memberPresent: true,
      roleUpdated: true,
      nicknameUpdated: false,
    })),
    syncNickname: vi.fn(async () => ({
      memberPresent: true,
      nicknameUpdated: true,
      nickname: playerRecord.tmName,
    })),
  } satisfies PlayerRegistrationEvents;
}

function handler(
  api: PlayerRegistryApi,
  registrationEvents = events(),
  manager = true,
) {
  const isManager = vi.fn(async () => manager);
  return {
    handler: new PlayerInteractionHandler(api, {
      isManager,
      registrationEvents,
    }),
    registrationEvents,
    isManager,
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

  it('keeps nickname self simple and gives staff user/TMID targeting for others', () => {
    const playerCommand = commandDefinitions[0] as any;
    const nicknameGroup = playerCommand.options.find((option: any) => option.name === 'nickname');
    const self = nicknameGroup.options.find((option: any) => option.name === 'self');
    const other = nicknameGroup.options.find((option: any) => option.name === 'other');
    expect(self.options ?? []).toEqual([]);
    expect(other.options.map((option: any) => option.name)).toEqual(['user', 'tmid']);
  });
});

describe('player registration permissions and TMIDs', () => {
  it('blocks registering others when the staff-server role check fails', async () => {
    const api = registry();
    const { handler: subject, isManager } = handler(api, events(), false);
    const test = interaction({
      group: 'register',
      subcommand: 'other',
      tmio: playerRecord.tmioLink,
      assignment: 'next',
      selectedUser: otherUser,
    });
    await subject.handle(test.mock as never);
    expect(isManager).toHaveBeenCalledWith(invoker.id);
    expect(api.register).not.toHaveBeenCalled();
    expect(test.reply()).toContain('Admin or Dev Team role in the Zenith staff server');
  });

  it('lets an authorized staff member register another player with a specific TMID', async () => {
    const api = registry();
    const audit = events();
    const { handler: subject } = handler(api, audit, true);
    const test = interaction({
      group: 'register',
      subcommand: 'other',
      tmio: playerRecord.tmioLink,
      assignment: 'specific',
      tmidNumber: 42,
      selectedUser: otherUser,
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
    expect(test.reply()).toContain('Discord nickname synced');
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
    const { handler: subject } = handler(api, events(), false);
    const test = interaction({ group: 'unregister', subcommand: 'self' });
    await subject.handle(test.mock as never);
    expect(api.unregister).not.toHaveBeenCalled();
    expect(test.reply()).toContain('Admin or Dev Team role in the Zenith staff server');
  });

  it('lets authorized staff unregister and emits a public audit event', async () => {
    const api = registry();
    const audit = events();
    const { handler: subject } = handler(api, audit, true);
    const test = interaction({
      group: 'unregister',
      subcommand: 'other',
      selectedUser: otherUser,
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

describe('player nickname synchronization', () => {
  it('lets a registered player refresh their own Trackmania name and nickname', async () => {
    const refreshed = { ...selfRecord, tmName: 'Fresh TM Name' };
    const api = registry({
      getByDiscordId: vi.fn(async () => selfRecord),
      register: vi.fn(async () => ({ created: false, player: refreshed })),
    });
    const audit = events();
    audit.syncNickname.mockResolvedValue({
      memberPresent: true,
      nicknameUpdated: true,
      nickname: refreshed.tmName,
    });
    const { handler: subject, isManager } = handler(api, audit, false);
    const test = interaction({ group: 'nickname', subcommand: 'self' });

    await subject.handle(test.mock as never);

    expect(isManager).not.toHaveBeenCalled();
    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: invoker.id,
      discordName: invoker.globalName,
      tmioLink: selfRecord.tmioLink,
    });
    expect(audit.syncNickname).toHaveBeenCalledWith(refreshed);
    expect(test.reply()).toContain('Fresh TM Name');
  });

  it('requires staff authority to sync another player nickname', async () => {
    const api = registry();
    const { handler: subject } = handler(api, events(), false);
    const test = interaction({
      group: 'nickname',
      subcommand: 'other',
      selectedUser: otherUser,
    });

    await subject.handle(test.mock as never);

    expect(api.getByDiscordId).not.toHaveBeenCalled();
    expect(test.reply()).toContain('Admin or Dev Team role in the Zenith staff server');
  });

  it('lets staff refresh another registered player and sync their nickname', async () => {
    const refreshed = { ...playerRecord, tmName: 'Updated Driver' };
    const api = registry({
      register: vi.fn(async () => ({ created: false, player: refreshed })),
    });
    const audit = events();
    audit.syncNickname.mockResolvedValue({
      memberPresent: true,
      nicknameUpdated: true,
      nickname: refreshed.tmName,
    });
    const { handler: subject } = handler(api, audit, true);
    const test = interaction({
      group: 'nickname',
      subcommand: 'other',
      selectedUser: otherUser,
    });

    await subject.handle(test.mock as never);

    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: otherUser.id,
      discordName: otherUser.globalName,
      tmioLink: playerRecord.tmioLink,
    });
    expect(audit.syncNickname).toHaveBeenCalledWith(refreshed);
    expect(test.reply()).toContain('Updated Driver');
  });
});
