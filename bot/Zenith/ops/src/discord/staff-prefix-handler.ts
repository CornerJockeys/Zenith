import {
  ActionRowBuilder,
  Client,
  Message,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  type User,
} from 'discord.js';
import type { PlayerRegistrationEvents } from './player-registration-audit.js';
import {
  PlayerRegistryApi,
  PlayerRegistryApiError,
  type PlayerRecord,
} from '../integrations/player-registry-api.js';

export type StaffCommandCategory = 'LO' | 'Admissions' | 'Scrims' | 'Dev' | 'Media';

const CATEGORY_ORDER: StaffCommandCategory[] = ['LO', 'Admissions', 'Scrims', 'Dev', 'Media'];
const HELP_CUSTOM_ID = 'zenith-help:';

function discordDisplayName(user: User): string {
  return user.globalName?.trim() || user.username;
}

function formatPlayer(player: PlayerRecord): string {
  return [
    `**${player.tmid}**`,
    `Discord: ${player.discordName} (${player.discordId})`,
    `Trackmania: ${player.tmName}`,
    `TMIO: ${player.tmioLink}`,
    `TM Account ID: ${player.tmAccountId}`,
  ].join('\n');
}

function friendlyApiError(error: PlayerRegistryApiError): string {
  switch (error.code) {
    case 'invalid_tmio_link': return 'That is not a valid Trackmania.io player profile link.';
    case 'tmio_player_not_found': return 'Trackmania.io could not find that player.';
    case 'tmio_unavailable':
    case 'tmio_invalid_response': return 'Trackmania.io could not be reached or returned an invalid response. Try again shortly.';
    case 'discord_already_registered':
      return error.player ? `That Discord account is already registered as ${error.player.tmid}.\n${formatPlayer(error.player)}` : 'That Discord account is already registered.';
    case 'tm_account_already_registered':
      return error.player ? `That Trackmania account is already registered as ${error.player.tmid}.\n${formatPlayer(error.player)}` : 'That Trackmania account is already registered.';
    case 'tmid_already_registered':
      return error.player ? `That TMID is already assigned.\n${formatPlayer(error.player)}` : 'That TMID is already assigned.';
    case 'player_tmid_mismatch':
      return error.player ? `That player is already registered as ${error.player.tmid}. Unregister them before assigning a different TMID.` : 'That player is already registered under a different TMID.';
    case 'player_not_found': return 'No registered player was found.';
    case 'invalid_tmid': return 'The TMID must be a positive whole number.';
    case 'invalid_next_tmid': return 'The next TMID must be a positive whole number.';
    case 'next_tmid_conflicts_with_active_players':
      return error.minimumNextTmidNumber ? `The next TMID cannot be set that low while higher TMIDs are active. The minimum safe value is TM${error.minimumNextTmidNumber}.` : 'The next TMID cannot be set that low while higher TMIDs are active.';
    case 'player_registration_not_configured': return 'Player record changes are not configured on the backend yet.';
    case 'player_registry_unavailable': return 'The player registry is temporarily unavailable.';
    case 'unauthorized': return 'Zenith is not authorized to modify player records.';
    default: return `Player operation failed (${error.code}).`;
  }
}

function parseDiscordId(value: string): string | null {
  const mention = value.match(/^<@!?(\d{5,32})>$/);
  if (mention) return mention[1];
  return /^\d{5,32}$/.test(value) ? value : null;
}

function normalizeTmid(value: string): string | null {
  const match = value.trim().toUpperCase().match(/^TM(\d+)$/);
  return match && Number(match[1]) > 0 ? `TM${Number(match[1])}` : null;
}

interface StaffCommandDefinition {
  name: string;
  category: StaffCommandCategory;
  usage: string;
  description: string;
  canUse(discordUserId: string): Promise<boolean>;
  run(message: Message, args: string[]): Promise<void>;
}

export interface StaffPrefixHandlerOptions {
  isManager: (discordUserId: string) => Promise<boolean>;
  registrationEvents: PlayerRegistrationEvents;
}

export class StaffPrefixHandler {
  private readonly commands: StaffCommandDefinition[];

  constructor(
    private readonly client: Client,
    private readonly playerRegistry: PlayerRegistryApi,
    private readonly options: StaffPrefixHandlerOptions,
  ) {
    const managerAccess = (discordUserId: string) => this.options.isManager(discordUserId);
    this.commands = [
      {
        name: 'register',
        category: 'Admissions',
        usage: 'z.register <@user|discord-id> <tmio-link> [next|TM<number>]',
        description: 'Register another player using the next TMID or a specific available TMID.',
        canUse: managerAccess,
        run: (message, args) => this.register(message, args),
      },
      {
        name: 'unregister',
        category: 'Admissions',
        usage: 'z.unregister [@user|discord-id|TM<number>]',
        description: 'Unregister yourself when no target is supplied, or unregister another player.',
        canUse: managerAccess,
        run: (message, args) => this.unregister(message, args),
      },
      {
        name: 'nickname',
        category: 'Admissions',
        usage: 'z.nickname <@user|discord-id|TM<number>>',
        description: 'Refresh a player’s Trackmania name and sync their league-server nickname.',
        canUse: managerAccess,
        run: (message, args) => this.nickname(message, args),
      },
      {
        name: 'tmid',
        category: 'Dev',
        usage: 'z.tmid set-next <number>',
        description: 'Set the next automatically assignable TMID number.',
        canUse: managerAccess,
        run: (message, args) => this.tmid(message, args),
      },
    ];
  }

  async handleMessage(message: Message): Promise<void> {
    if (message.author.bot || !message.guild) return;
    const content = message.content.trim();
    if (!content.toLowerCase().startsWith('z.')) return;

    const body = content.slice(2).trim();
    const [rawName = '', ...args] = body.split(/\s+/);
    const name = rawName.toLowerCase();

    if (name === 'help') {
      await this.help(message);
      return;
    }

    const command = this.commands.find((candidate) => candidate.name === name);
    if (!command) {
      await message.reply('Unknown Zenith command. Use `z.help` to see the commands available to you.');
      return;
    }

    if (!(await command.canUse(message.author.id))) {
      await message.reply('You do not have access to that Zenith command. Use `z.help` to see the commands available to you.');
      return;
    }

    try {
      await command.run(message, args);
    } catch (error) {
      if (error instanceof PlayerRegistryApiError) {
        await message.reply(friendlyApiError(error));
        return;
      }
      console.error(`Restricted command z.${command.name} failed`, error);
      await message.reply('That Zenith command failed unexpectedly.');
    }
  }

  async handleHelpSelection(interaction: StringSelectMenuInteraction): Promise<void> {
    if (!interaction.customId.startsWith(HELP_CUSTOM_ID)) return;
    const ownerId = interaction.customId.slice(HELP_CUSTOM_ID.length);
    if (interaction.user.id !== ownerId) {
      await interaction.reply({
        content: 'Run `z.help` yourself to see the commands available to your account.',
        ephemeral: true,
      });
      return;
    }

    const requested = interaction.values[0] as StaffCommandCategory | undefined;
    const available = await this.availableCommands(interaction.user.id);
    const commands = available.filter((command) => command.category === requested);
    if (!requested || commands.length === 0) {
      await interaction.update({
        content: 'You no longer have access to that command category. Run `z.help` again.',
        components: [],
      });
      return;
    }

    await interaction.update({
      content: this.categoryHelp(requested, commands),
      components: [this.helpRow(ownerId, this.categories(available))],
    });
  }

  private async availableCommands(discordUserId: string): Promise<StaffCommandDefinition[]> {
    const decisions = await Promise.all(
      this.commands.map(async (command) => ({ command, allowed: await command.canUse(discordUserId) })),
    );
    return decisions.filter(({ allowed }) => allowed).map(({ command }) => command);
  }

  private categories(commands: StaffCommandDefinition[]): StaffCommandCategory[] {
    const available = new Set(commands.map((command) => command.category));
    return CATEGORY_ORDER.filter((category) => available.has(category));
  }

  private helpRow(ownerId: string, categories: StaffCommandCategory[]) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`${HELP_CUSTOM_ID}${ownerId}`)
      .setPlaceholder('Choose a Zenith command category')
      .addOptions(categories.map((category) => ({ label: category, value: category })));
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }

  private categoryHelp(category: StaffCommandCategory, commands: StaffCommandDefinition[]): string {
    return [
      `**Zenith ${category} Commands**`,
      '',
      ...commands.flatMap((command) => [
        `\`${command.usage}\``,
        command.description,
        '',
      ]),
    ].join('\n').trim();
  }

  private async help(message: Message): Promise<void> {
    const available = await this.availableCommands(message.author.id);
    if (available.length === 0) {
      await message.reply('You do not currently have access to any restricted `z.` commands. Public player tools remain available under `/player`.');
      return;
    }

    const categories = this.categories(available);
    await message.reply({
      content: `Which Zenith command category do you want?\n\n${categories.join(' • ')}`,
      components: [this.helpRow(message.author.id, categories)],
      allowedMentions: { repliedUser: false },
    });
  }

  private async userFromTarget(raw: string): Promise<User | null> {
    const discordId = parseDiscordId(raw);
    if (!discordId) return null;
    return this.client.users.fetch(discordId).catch(() => null);
  }

  private async playerFromTarget(raw: string, fallbackDiscordId?: string): Promise<PlayerRecord | null> {
    const tmid = normalizeTmid(raw);
    if (tmid) return this.playerRegistry.getByTmid(tmid);
    const discordId = parseDiscordId(raw) ?? fallbackDiscordId ?? null;
    return discordId ? this.playerRegistry.getByDiscordId(discordId) : null;
  }

  private async register(message: Message, args: string[]): Promise<void> {
    if (args.length < 2 || args.length > 3) {
      await message.reply('Usage: `z.register <@user|discord-id> <tmio-link> [next|TM<number>]`');
      return;
    }

    const targetUser = await this.userFromTarget(args[0]);
    if (!targetUser) {
      await message.reply('I could not resolve that Discord account. Mention the player or provide a valid Discord user ID.');
      return;
    }

    const assignment = (args[2] ?? 'next').toLowerCase();
    let tmidNumber: number | undefined;
    if (assignment !== 'next') {
      const tmid = normalizeTmid(assignment);
      if (!tmid) {
        await message.reply('The TMID choice must be `next` or a value such as `TM12`.');
        return;
      }
      tmidNumber = Number(tmid.slice(2));
    }

    const result = await this.playerRegistry.register({
      actorDiscordId: message.author.id,
      discordId: targetUser.id,
      discordName: discordDisplayName(targetUser),
      tmioLink: args[1],
      ...(tmidNumber == null ? {} : { tmidNumber }),
    });

    let note = '';
    try {
      const audit = await this.options.registrationEvents.onRegistered(
        result.player,
        message.author.id,
        result.created,
      );
      if (result.created && audit.posted) note += '\nA public registration record was posted.';
      if (audit.warning) note += `\n${audit.warning}`;
    } catch (error) {
      console.error('Restricted registration Discord audit failed', error);
      note += '\nThe player record was saved, but the public registration message, role, or nickname update failed.';
    }

    await message.reply(`${result.created ? 'Player registered.' : 'Player was already registered; names were refreshed.'}\n\n${formatPlayer(result.player)}${note}`);
  }

  private async unregister(message: Message, args: string[]): Promise<void> {
    if (args.length > 1) {
      await message.reply('Usage: `z.unregister [@user|discord-id|TM<number>]`');
      return;
    }

    const player = args[0]
      ? await this.playerFromTarget(args[0])
      : await this.playerRegistry.getByDiscordId(message.author.id);
    if (!player) {
      await message.reply('No registered player was found.');
      return;
    }

    const result = await this.playerRegistry.unregister({
      actorDiscordId: message.author.id,
      tmid: player.tmid,
    });

    let note = '';
    try {
      const audit = await this.options.registrationEvents.onUnregistered(result.player, message.author.id);
      if (audit.posted) note += '\nA public unregistration record was posted.';
      if (audit.warning) note += `\n${audit.warning}`;
    } catch (error) {
      console.error('Restricted unregistration Discord audit failed', error);
      note += '\nThe player record was removed, but the public unregistration message or Discord role update failed.';
    }

    const nextTmid = Number.isSafeInteger(result.nextTmidNumber)
      ? `\nNext assignable TMID: **TM${result.nextTmidNumber}**.`
      : '';
    await message.reply(`Player unregistered.${nextTmid}\n\n${formatPlayer(result.player)}${note}`);
  }

  private async nickname(message: Message, args: string[]): Promise<void> {
    if (args.length !== 1) {
      await message.reply('Usage: `z.nickname <@user|discord-id|TM<number>>`');
      return;
    }

    const player = await this.playerFromTarget(args[0]);
    if (!player) {
      await message.reply('No registered player was found.');
      return;
    }

    const targetUser = await this.client.users.fetch(player.discordId).catch(() => null);
    const refreshed = await this.playerRegistry.register({
      actorDiscordId: message.author.id,
      discordId: player.discordId,
      discordName: targetUser ? discordDisplayName(targetUser) : player.discordName,
      tmioLink: player.tmioLink,
    });
    const nickname = await this.options.registrationEvents.syncNickname(refreshed.player);
    if (!nickname.nicknameUpdated) {
      await message.reply(`Trackmania name refreshed to **${refreshed.player.tmName}**, but the Discord nickname was not updated.\n${nickname.warning ?? 'Nickname sync failed.'}`);
      return;
    }

    const note = nickname.warning ? `\n${nickname.warning}` : '';
    await message.reply(`Discord nickname synced to **${nickname.nickname}** from the current Trackmania name.${note}`);
  }

  private async tmid(message: Message, args: string[]): Promise<void> {
    if (args.length !== 2 || args[0].toLowerCase() !== 'set-next') {
      await message.reply('Usage: `z.tmid set-next <number>`');
      return;
    }

    const nextTmidNumber = Number(args[1]);
    if (!Number.isSafeInteger(nextTmidNumber) || nextTmidNumber < 1) {
      await message.reply('The next TMID must be a positive whole number.');
      return;
    }

    const result = await this.playerRegistry.setNextTmid({
      actorDiscordId: message.author.id,
      nextTmidNumber,
    });
    await message.reply(`Next TMID set to **TM${result.nextTmidNumber}**.`);
  }
}
