import { describe, expect, it, vi } from 'vitest';
import { PermissionsBitField } from 'discord.js';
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
  subcommand: 'register' | 'unregister';
  who: 'self' | 'other';
  selectedUser?: typeof otherUser | null;
  tmio?: string;
  tmid?: string;
  manualDiscordId?: string;
  manualDiscordName?: string;
  canManageOthers?: boolean;
}) {
  let reply = '';
  const valueMap: Record<string, string | null> = {
    who: options.who,
    tmio: options.tmio ?? null,
    tmid: options.tmid ?? null,
    discord_id: options.manualDiscordId ?? null,
    discord_name: options.manualDiscordName ?? null,
  };

  return {
    mock: {
      commandName: 'player',
      user: invoker,
      memberPermissions: new PermissionsBitField(
        options.canManageOthers ? PermissionsBitField.Flags.ManageGuild : 0n,
      ),
      options: {
        getSubcommand: () => options.subcommand,
        getString: (name: string, required?: boolean) => {
          const value = valueMap[name] ?? null;
          if (required && value == null) throw new Error(`${name} is required`);
          return value;
        },
        getUser: (name: string) => (name === 'user' ? options.selectedUser ?? null : null),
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
    unregister: vi.fn(async () => ({ deleted: true, player: playerRecord })),
    getByDiscordId: vi.fn(async () => playerRecord),
    getByTmid: vi.fn(async () => playerRecord),
    ...overrides,
  } as unknown as PlayerRegistryApi;
}

describe('player registration targeting', () => {
  it('does not silently register the invoker when Someone else has no target', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      subcommand: 'register',
      who: 'other',
      tmio: playerRecord.tmioLink,
      canManageOthers: true,
    });

    await handler.handle(testInteraction.mock as never);

    expect(api.register).not.toHaveBeenCalled();
    expect(testInteraction.reply()).toContain('Select their Discord `user`');
  });

  it('registers the selected Discord user when Someone else is chosen', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      subcommand: 'register',
      who: 'other',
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

  it('rejects another Discord identity when Myself is chosen', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      subcommand: 'register',
      who: 'self',
      selectedUser: otherUser,
      tmio: playerRecord.tmioLink,
    });

    await handler.handle(testInteraction.mock as never);

    expect(api.register).not.toHaveBeenCalled();
    expect(testInteraction.reply()).toContain('You selected **Myself**');
  });

  it('unregisters the invoking player when Myself is chosen', async () => {
    const api = registry();
    const handler = new InteractionHandler(api);
    const testInteraction = interaction({
      subcommand: 'unregister',
      who: 'self',
    });

    await handler.handle(testInteraction.mock as never);

    expect(api.getByDiscordId).toHaveBeenCalledWith(invoker.id);
    expect(api.unregister).toHaveBeenCalledWith({
      actorDiscordId: invoker.id,
      tmid: playerRecord.tmid,
    });
    expect(testInteraction.reply()).toContain('is retired and will not be reassigned');
  });
});
