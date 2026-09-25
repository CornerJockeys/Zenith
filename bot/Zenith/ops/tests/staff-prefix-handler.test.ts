import { describe, expect, it, vi } from 'vitest';
import { StaffPrefixHandler } from '../src/discord/staff-prefix-handler.js';
import type { PlayerRegistrationEvents } from '../src/discord/player-registration-audit.js';
import type { PlayerRegistryApi } from '../src/integrations/player-registry-api.js';

function registry() {
  return {
    health: vi.fn(async () => ({ status: 'ok', leagueId: 'Zenith' })),
    getByDiscordId: vi.fn(async () => null),
    setNextTmid: vi.fn(async (input: { nextTmidNumber: number }) => ({
      nextTmidNumber: input.nextTmidNumber,
    })),
  } as unknown as PlayerRegistryApi;
}

function events() {
  return {
    onRegistered: vi.fn(),
    onUnregistered: vi.fn(),
    syncNickname: vi.fn(),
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

function client() {
  return {
    isReady: vi.fn(() => true),
    users: {
      fetch: vi.fn(async () => null),
    },
  } as never;
}

function message(content: string) {
  const replies: unknown[] = [];
  return {
    mock: {
      content,
      guild: {},
      author: { id: '111111111111111111', bot: false },
      reply: vi.fn(async (value: unknown) => {
        replies.push(value);
        return undefined;
      }),
    },
    replies,
  };
}

describe('restricted z commands', () => {
  it('shows only categories containing commands the caller can use', async () => {
    const api = registry();
    const subject = new StaffPrefixHandler(client(), api, {
      isManager: vi.fn(async () => true),
      registrationEvents: events(),
    });
    const test = message('z.help');

    await subject.handleMessage(test.mock as never);

    const reply = test.replies[0] as any;
    expect(reply.content).toContain('Admissions');
    expect(reply.content).toContain('Dev');
    expect(reply.content).not.toContain('LO');
    expect(reply.content).not.toContain('Scrims');
    expect(reply.content).not.toContain('Media');
    const menu = reply.components[0].toJSON().components[0];
    expect(menu.options.map((option: any) => option.value)).toEqual(['Admissions', 'Dev']);
  });

  it('does not reveal restricted command categories to an unauthorized caller', async () => {
    const api = registry();
    const subject = new StaffPrefixHandler(client(), api, {
      isManager: vi.fn(async () => false),
      registrationEvents: events(),
    });
    const test = message('z.help');

    await subject.handleMessage(test.mock as never);

    expect(String(test.replies[0])).toContain('do not currently have access');
  });

  it('opens a guided target picker when a target command has no arguments', async () => {
    const api = registry();
    const subject = new StaffPrefixHandler(client(), api, {
      isManager: vi.fn(async () => true),
      registrationEvents: events(),
    });
    const test = message('z.unregister');

    await subject.handleMessage(test.mock as never);

    const reply = test.replies[0] as any;
    expect(reply.content).toContain('Who do you want to unregister');
    const menu = reply.components[0].toJSON().components[0];
    expect(menu.options.map((option: any) => option.value)).toEqual(['self', 'user', 'tmid']);
  });

  it('opens guided registration instead of requiring the full syntax', async () => {
    const api = registry();
    const subject = new StaffPrefixHandler(client(), api, {
      isManager: vi.fn(async () => true),
      registrationEvents: events(),
    });
    const test = message('z.register');

    await subject.handleMessage(test.mock as never);

    const reply = test.replies[0] as any;
    expect(reply.content).toContain('identify the player');
    const menu = reply.components[0].toJSON().components[0];
    expect(menu.options.map((option: any) => option.value)).toEqual(['server-user', 'manual']);
  });

  it('runs staff TMID controls through the z prefix', async () => {
    const api = registry();
    const subject = new StaffPrefixHandler(client(), api, {
      isManager: vi.fn(async () => true),
      registrationEvents: events(),
    });
    const test = message('z.tmid set-next 7');

    await subject.handleMessage(test.mock as never);

    expect(api.setNextTmid).toHaveBeenCalledWith({
      actorDiscordId: '111111111111111111',
      nextTmidNumber: 7,
    });
    expect(String(test.replies[0])).toContain('TM7');
  });

  it('reports bot, backend, registry, and Discord integration status', async () => {
    const api = registry();
    const audit = events();
    const subject = new StaffPrefixHandler(client(), api, {
      isManager: vi.fn(async () => true),
      registrationEvents: audit,
    });
    const test = message('z.status');

    await subject.handleMessage(test.mock as never);

    expect(api.health).toHaveBeenCalled();
    expect(audit.status).toHaveBeenCalled();
    expect(String(test.replies[0])).toContain('Zenith OPS Status');
    expect(String(test.replies[0])).toContain('Backend: online (Zenith)');
  });
});
