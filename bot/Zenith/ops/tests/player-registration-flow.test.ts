import { describe, expect, it, vi } from 'vitest';
import { PermissionsBitField } from 'discord.js';
import { commandDefinitions } from '../src/discord/commands.js';
import { InteractionHandler } from '../src/discord/interaction-handler.js';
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
  group?: 'register' | 'unregister' | 'tmid' | null;
  subcommand: 'self' | 'other' | 'set-next' | 'show';
  selectedUser?: typeof otherUser | null;
  tmio?: string;
  tmid?: string;
  manualDiscordId?: string;
  manualDiscordName?: string;
  nextTmidNumber?: number;
  canManageOthers?: boolean;
}) {
  let reply = '';
  const valueMap: Record<string, string | null> = {
    tmio: options.tmio ?? null,
    tmid: options.tmid ?? null,
    discord_id: options.manualDiscordId ?? null,
    discord_name: options.manualDiscordName ?? null,
  };
  const getUser = vi.fn((name: string) =>
    name === 'user' ? options.selectedUser ?? null : null,
  );
  const getString = vi.fn((name: string, required?: boolean) => {
    const value = valueMap[name] ?? null;
    if (required && value == null) throw new Error(`${name} is required`);
    return value;
  });

  return {
    mock: {
      commandName: 'player',
      user: invoker,
      memberPermissions: new PermissionsBitField(
        options.canManageOthers ? PermissionsBitField.Flags.ManageGuild : 0n,
      ),
      options: {
        getSubcommandGroup: () => options.group ?? null,
        getSubcommand: () => options.subcommand,
        getString,
        getUser,
        getInteger: (name: string, required?: boolean) => {
          const value = name === 'number' ? options.nextTmidNumber ?? null : null;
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

describe('player command shape', () => {
  it('shows only relevant options for self and other unregister flows', () => {
    const playerCommand = commandDefinitions[0] as any;
    const unregisterGroup = playerCommand.options.find(
      (option: any) => option.name === 'unregister',
    );
    const self = unregisterGroup.options.find((option: any) => option.name === 'self');
    const other = unregisterGroup.options.find((option: any) => option.name === 'other');

    expect(self.options ?? []).toEqual([]);
    expect(other.options.map((option: any) => option.name)).toEqual(['user', 'tmid']);
  });

  it('shows only TMIO for self registration', () => {
    const playerCommand = commandDefinitions[0] as any;
    const registerGroup = playerCommand.options.find(
      (option: any) => option.name === 'register',
    );
    const self = registerGroup.options.find((option: any) => option.name === 'self');
    const other = registerGroup.options.find((option: any) => option.name === 'other');

    expect(self.options.map((option: any) => option.name)).toEqual(['tmio']);
    expect(other.options.map((option: any) => option.name)).toEqual([
      'tmio',
      'user',
      'discord_id',
      'discord_name',
    ]);
  });
});

describe('player registration targeting', () => {
  it('does not silently register the invoker when other has no target', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      group: 'register',
      subcommand: 'other',
      tmio: playerRecord.tmioLink,
      canManageOthers: true,
    });

    await handler.handle(testInteraction.mock as never);

    expect(api.register).not.toHaveBeenCalled();
    expect(testInteraction.reply()).toContain('Select their Discord `user`');
  });

  it('registers the selected Discord user when other is chosen', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      group: 'register',
      subcommand: 'other',
      selectedUser: otherUser,
      tmio: playerRecord.tmioLink,
      canManageOthers: true,
    });

    await handler.handle(testInteraction.mock as never);

    expect(api.register).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      discordId: otherUser.id,
      discordName: otherUser.globalName,
      tmioLink: playerRecord.tmioLink,
    });
  });

  it('unregisters self without reading user or TMID options', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      group: 'unregister',
      subcommand: 'self',
    });

    await handler.handle(testInteraction.mock as never);

    expect(testInteraction.getUser).not.toHaveBeenCalled();
    expect(testInteraction.getString).not.toHaveBeenCalled();
    expect(api.getByDiscordId).toHaveBeenCalledWith(invoker.id);
    expect(api.unregister).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      tmid: playerRecord.tmid,
    });
    expect(testInteraction.reply()).toContain('Next assignable TMID: **TM1**');
  });

  it('lets staff set the next TMID number', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      group: 'tmid',
      subcommand: 'set-next',
      nextTmidNumber: 1,
      canManageOthers: true,
    });

    await handler.handle(testInteraction.mock as never);

    expect(api.setNextTmid).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      nextTmidNumber: 1,
    });
    expect(testInteraction.reply()).toContain('Next TMID set to **TM1**');
  });
});
