import {
  ActionRowBuilder,
  Client,
  Message,
  ModalBuilder,
  ModalSubmitInteraction,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  UserSelectMenuInteraction,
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
const UI_PREFIX = 'zenith-z';

type GuidedCommand =
  | 'register'
  | 'unregister'
  | 'nickname'
  | 'sync'
  | 'player'
  | 'access'
  | 'tmid';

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
  const normalized = value.trim().toUpperCase();
  const candidate = /^\d+$/.test(normalized) ? `TM${normalized}` : normalized;
  const match = candidate.match(/^TM(\d+)$/);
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

interface ParsedUiId {
  command: GuidedCommand;
  step: string;
  ownerId: string;
  rest: string[];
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
        usage: 'z.register [@user|discord-id tmio-link next|TM<number>]',
        description: 'Register another player. Run without arguments for the guided registration menu.',
        canUse: managerAccess,
        run: (message, args) => this.register(message, args),
      },
      {
        name: 'unregister',
        category: 'Admissions',
        usage: 'z.unregister [@user|discord-id|TM<number>]',
        description: 'Unregister a player. Run without arguments to choose the target interactively.',
        canUse: managerAccess,
        run: (message, args) => this.unregister(message, args),
      },
      {
        name: 'nickname',
        category: 'Admissions',
        usage: 'z.nickname [@user|discord-id|TM<number>]',
        description: 'Refresh a Trackmania name and sync the league-server nickname.',
        canUse: managerAccess,
        run: (message, args) => this.nickname(message, args),
      },
      {
        name: 'sync',
        category: 'Admissions',
        usage: 'z.sync [@user|discord-id|TM<number>]',
        description: 'Repair a player record, registered-player role, and Trackmania nickname in one pass.',
        canUse: managerAccess,
        run: (message, args) => this.sync(message, args),
      },
      {
        name: 'player',
        category: 'Admissions',
        usage: 'z.player [@user|discord-id|TM<number>]',
        description: 'View the internal player record for a registered player.',
        canUse: managerAccess,
        run: (message, args) => this.player(message, args),
      },
      {
        name: 'tmid',
        category: 'Dev',
        usage: 'z.tmid [set-next <number>]',
        description: 'Manage TMID assignment. Run without arguments for the guided TMID menu.',
        canUse: managerAccess,
        run: (message, args) => this.tmid(message, args),
      },
      {
        name: 'access',
        category: 'Dev',
        usage: 'z.access [@user|discord-id]',
        description: 'Show which Zenith command categories and commands a staff member can use.',
        canUse: managerAccess,
        run: (message, args) => this.access(message, args),
      },
      {
        name: 'status',
        category: 'Dev',
        usage: 'z.status',
        description: 'Check the bot, backend, player registry, Discord guilds, role, channel, and bot permissions.',
        canUse: managerAccess,
        run: (message, args) => this.status(message, args),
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

    const command = this.commandByName(name);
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

  async handleStringSelection(interaction: StringSelectMenuInteraction): Promise<void> {
    if (interaction.customId.startsWith(HELP_CUSTOM_ID)) {
      await this.handleHelpSelection(interaction);
      return;
    }

    const parsed = this.parseUiId(interaction.customId);
    if (!parsed) return;
    if (!(await this.ensureInteractionAccess(interaction, parsed))) return;

    const value = interaction.values[0] ?? '';
    try {
      if (parsed.command === 'register' && parsed.step === 'target-method') {
        if (value === 'server-user') {
          await interaction.update({
            content: 'Choose the Discord user to register. If they are only in the league server, run `z.register` there so they appear in this picker.',
            components: [this.userRow('register', 'user', parsed.ownerId, 'Choose a Discord user')],
          });
          return;
        }
        if (value === 'manual') {
          await interaction.showModal(this.manualRegisterModal(parsed.ownerId));
          return;
        }
      }

      if (parsed.command === 'register' && parsed.step === 'assignment') {
        const targetId = parsed.rest[0];
        if (!targetId || (value !== 'next' && value !== 'specific')) return;
        await interaction.showModal(this.registerModal(parsed.ownerId, targetId, value));
        return;
      }

      if (parsed.command === 'tmid' && parsed.step === 'operation') {
        if (value !== 'set-next') return;
        await interaction.showModal(this.setNextTmidModal(parsed.ownerId));
        return;
      }

      if (parsed.step === 'target-kind') {
        if (value === 'self') {
          await this.updateWithResult(
            interaction,
            () => this.performTargetCommand(parsed.command, parsed.ownerId, parsed.ownerId),
          );
          return;
        }
        if (value === 'user') {
          await interaction.update({
            content: `Choose the Discord user for **z.${parsed.command}**.`,
            components: [this.userRow(parsed.command, 'user', parsed.ownerId, 'Choose a Discord user')],
          });
          return;
        }
        if (value === 'tmid') {
          await interaction.showModal(this.targetTmidModal(parsed.command, parsed.ownerId));
          return;
        }
      }
    } catch (error) {
      await this.replyInteractionError(interaction, error, true);
    }
  }

  async handleUserSelection(interaction: UserSelectMenuInteraction): Promise<void> {
    const parsed = this.parseUiId(interaction.customId);
    if (!parsed || parsed.step !== 'user') return;
    if (!(await this.ensureInteractionAccess(interaction, parsed))) return;

    const user = interaction.users.first();
    if (!user) {
      await interaction.reply({ content: 'No Discord user was selected.', ephemeral: true });
      return;
    }

    try {
      if (parsed.command === 'register') {
        await interaction.update({
          content: `Registering <@${user.id}>. Choose how Zenith should assign the TMID.`,
          components: [this.assignmentRow(parsed.ownerId, user.id)],
          allowedMentions: { parse: [] },
        });
        return;
      }

      await this.updateWithResult(
        interaction,
        () => this.performTargetCommand(parsed.command, parsed.ownerId, user.id),
      );
    } catch (error) {
      await this.replyInteractionError(interaction, error, true);
    }
  }

  async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    const parsed = this.parseUiId(interaction.customId);
    if (!parsed) return;
    if (!(await this.ensureInteractionAccess(interaction, parsed))) return;

    try {
      let result: string;
      if (parsed.command === 'register' && parsed.step === 'submit') {
        const targetId = parsed.rest[0];
        const assignment = parsed.rest[1];
        const user = targetId ? await this.client.users.fetch(targetId).catch(() => null) : null;
        if (!user) {
          await interaction.reply({ content: 'I could not resolve that Discord user anymore.', ephemeral: true });
          return;
        }
        const tmioLink = interaction.fields.getTextInputValue('tmio').trim();
        let tmidNumber: number | undefined;
        if (assignment === 'specific') {
          const tmid = normalizeTmid(interaction.fields.getTextInputValue('tmid'));
          if (!tmid) {
            await interaction.reply({ content: 'Enter a valid TMID such as `TM12` or `12`.', ephemeral: true });
            return;
          }
          tmidNumber = Number(tmid.slice(2));
        }
        result = await this.performRegister(
          parsed.ownerId,
          { id: user.id, name: discordDisplayName(user) },
          tmioLink,
          tmidNumber,
        );
      } else if (parsed.command === 'register' && parsed.step === 'manual-submit') {
        const discordId = parseDiscordId(interaction.fields.getTextInputValue('discord_id').trim());
        if (!discordId) {
          await interaction.reply({ content: 'Enter a valid Discord user ID.', ephemeral: true });
          return;
        }
        const fetched = await this.client.users.fetch(discordId).catch(() => null);
        const enteredName = interaction.fields.getTextInputValue('discord_name').trim();
        const discordName = fetched ? discordDisplayName(fetched) : enteredName;
        if (!discordName) {
          await interaction.reply({ content: 'I could not resolve that Discord account, so a Discord name is required for the fallback record.', ephemeral: true });
          return;
        }
        const tmioLink = interaction.fields.getTextInputValue('tmio').trim();
        const rawTmid = interaction.fields.getTextInputValue('tmid').trim();
        let tmidNumber: number | undefined;
        if (rawTmid) {
          const tmid = normalizeTmid(rawTmid);
          if (!tmid) {
            await interaction.reply({ content: 'The TMID must be blank for Next TMID, or a value such as `TM12` or `12`.', ephemeral: true });
            return;
          }
          tmidNumber = Number(tmid.slice(2));
        }
        result = await this.performRegister(
          parsed.ownerId,
          { id: discordId, name: discordName },
          tmioLink,
          tmidNumber,
        );
      } else if (parsed.command === 'tmid' && parsed.step === 'set-next') {
        const nextTmidNumber = Number(interaction.fields.getTextInputValue('number').trim());
        if (!Number.isSafeInteger(nextTmidNumber) || nextTmidNumber < 1) {
          await interaction.reply({ content: 'The next TMID must be a positive whole number.', ephemeral: true });
          return;
        }
        result = await this.performSetNextTmid(parsed.ownerId, nextTmidNumber);
      } else if (parsed.step === 'tmid-target') {
        const tmid = normalizeTmid(interaction.fields.getTextInputValue('tmid'));
        if (!tmid) {
          await interaction.reply({ content: 'Enter a valid TMID such as `TM12` or `12`.', ephemeral: true });
          return;
        }
        result = await this.performTargetCommand(parsed.command, parsed.ownerId, tmid);
      } else {
        return;
      }

      await interaction.reply({ content: result, ephemeral: true });
    } catch (error) {
      await this.replyInteractionError(interaction, error, false);
    }
  }

  private commandByName(name: string): StaffCommandDefinition | undefined {
    return this.commands.find((candidate) => candidate.name === name);
  }

  private parseUiId(customId: string): ParsedUiId | null {
    const [prefix, command, step, ownerId, ...rest] = customId.split(':');
    if (prefix !== UI_PREFIX || !command || !step || !ownerId) return null;
    if (!['register', 'unregister', 'nickname', 'sync', 'player', 'access', 'tmid'].includes(command)) {
      return null;
    }
    return { command: command as GuidedCommand, step, ownerId, rest };
  }

  private async ensureInteractionAccess(
    interaction: StringSelectMenuInteraction | UserSelectMenuInteraction | ModalSubmitInteraction,
    parsed: ParsedUiId,
  ): Promise<boolean> {
    if (interaction.user.id !== parsed.ownerId) {
      await interaction.reply({
        content: 'Run the `z.` command yourself to open a control that belongs to you.',
        ephemeral: true,
      });
      return false;
    }
    const command = this.commandByName(parsed.command);
    if (!command || !(await command.canUse(interaction.user.id))) {
      await interaction.reply({
        content: 'You no longer have access to that Zenith command.',
        ephemeral: true,
      });
      return false;
    }
    return true;
  }

  private async updateWithResult(
    interaction: StringSelectMenuInteraction | UserSelectMenuInteraction,
    operation: () => Promise<string>,
  ): Promise<void> {
    const content = await operation();
    await interaction.update({ content, components: [] });
  }

  private async replyInteractionError(
    interaction: StringSelectMenuInteraction | UserSelectMenuInteraction | ModalSubmitInteraction,
    error: unknown,
    update: boolean,
  ): Promise<void> {
    const content = error instanceof PlayerRegistryApiError
      ? friendlyApiError(error)
      : 'That Zenith command failed unexpectedly.';
    if (!(error instanceof PlayerRegistryApiError)) {
      console.error('Guided Zenith command failed', error);
    }
    if (update && (interaction.isStringSelectMenu() || interaction.isUserSelectMenu())) {
      await interaction.update({ content, components: [] }).catch(() => undefined);
      return;
    }
    await interaction.reply({ content, ephemeral: true }).catch(() => undefined);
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
      'Run a command by itself to open its guided menu when one is available.',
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

  private uiId(command: GuidedCommand, step: string, ownerId: string, ...rest: string[]): string {
    return [UI_PREFIX, command, step, ownerId, ...rest].join(':');
  }

  private userRow(command: GuidedCommand, step: string, ownerId: string, placeholder: string) {
    const menu = new UserSelectMenuBuilder()
      .setCustomId(this.uiId(command, step, ownerId))
      .setPlaceholder(placeholder)
      .setMinValues(1)
      .setMaxValues(1);
    return new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(menu);
  }

  private targetKindRow(
    command: Exclude<GuidedCommand, 'register' | 'tmid'>,
    ownerId: string,
    options: Array<'self' | 'user' | 'tmid'>,
  ) {
    const labels: Record<'self' | 'user' | 'tmid', string> = {
      self: 'Myself',
      user: 'Discord User',
      tmid: 'TMID',
    };
    const menu = new StringSelectMenuBuilder()
      .setCustomId(this.uiId(command, 'target-kind', ownerId))
      .setPlaceholder('Choose how to find the player')
      .addOptions(options.map((value) => ({ label: labels[value], value })));
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }

  private assignmentRow(ownerId: string, targetId: string) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(this.uiId('register', 'assignment', ownerId, targetId))
      .setPlaceholder('Choose TMID assignment')
      .addOptions(
        { label: 'Next TMID', value: 'next', description: 'Use the next automatic TMID' },
        { label: 'Specific TMID', value: 'specific', description: 'Enter a specific available TMID' },
      );
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }

  private registerTargetMethodRow(ownerId: string) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(this.uiId('register', 'target-method', ownerId))
      .setPlaceholder('Choose how to identify the player')
      .addOptions(
        {
          label: 'Choose user from this server',
          value: 'server-user',
          description: 'Use Discord’s user picker for this server',
        },
        {
          label: 'Enter Discord ID manually',
          value: 'manual',
          description: 'Use this when the player is not in this server',
        },
      );
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }

  private tmidOperationRow(ownerId: string) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(this.uiId('tmid', 'operation', ownerId))
      .setPlaceholder('Choose a TMID action')
      .addOptions({
        label: 'Set next TMID',
        value: 'set-next',
        description: 'Change the next automatic TMID number',
      });
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }

  private registerModal(ownerId: string, targetId: string, assignment: 'next' | 'specific') {
    const modal = new ModalBuilder()
      .setCustomId(this.uiId('register', 'submit', ownerId, targetId, assignment))
      .setTitle(assignment === 'specific' ? 'Register player with TMID' : 'Register player');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('tmio')
          .setLabel('Trackmania.io profile link')
          .setStyle(TextInputStyle.Short)
          .setRequired(true),
      ),
    );
    if (assignment === 'specific') {
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('tmid')
            .setLabel('Specific TMID (example: TM12)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      );
    }
    return modal;
  }

  private manualRegisterModal(ownerId: string) {
    return new ModalBuilder()
      .setCustomId(this.uiId('register', 'manual-submit', ownerId))
      .setTitle('Register player by Discord ID')
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('discord_id')
            .setLabel('Discord user ID')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('discord_name')
            .setLabel('Discord name (fallback if user is unresolved)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('tmio')
            .setLabel('Trackmania.io profile link')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('tmid')
            .setLabel('TMID (leave blank for Next TMID)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false),
        ),
      );
  }

  private targetTmidModal(command: Exclude<GuidedCommand, 'register' | 'tmid' | 'access'>, ownerId: string) {
    return new ModalBuilder()
      .setCustomId(this.uiId(command, 'tmid-target', ownerId))
      .setTitle(`Zenith ${command}`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('tmid')
            .setLabel('Player TMID (example: TM12)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      );
  }

  private setNextTmidModal(ownerId: string) {
    return new ModalBuilder()
      .setCustomId(this.uiId('tmid', 'set-next', ownerId))
      .setTitle('Set next Zenith TMID')
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('number')
            .setLabel('Next TMID number (example: 1)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      );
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

  private async performRegister(
    actorDiscordId: string,
    target: { id: string; name: string },
    tmioLink: string,
    tmidNumber?: number,
  ): Promise<string> {
    const result = await this.playerRegistry.register({
      actorDiscordId,
      discordId: target.id,
      discordName: target.name,
      tmioLink,
      ...(tmidNumber == null ? {} : { tmidNumber }),
    });

    let note = '';
    try {
      const audit = await this.options.registrationEvents.onRegistered(
        result.player,
        actorDiscordId,
        result.created,
      );
      if (result.created && audit.posted) note += '\nA public registration record was posted.';
      if (audit.warning) note += `\n${audit.warning}`;
    } catch (error) {
      console.error('Restricted registration Discord audit failed', error);
      note += '\nThe player record was saved, but the public registration message, role, or nickname update failed.';
    }

    return `${result.created ? 'Player registered.' : 'Player was already registered; names were refreshed.'}\n\n${formatPlayer(result.player)}${note}`;
  }

  private async performUnregister(actorDiscordId: string, player: PlayerRecord): Promise<string> {
    const result = await this.playerRegistry.unregister({
      actorDiscordId,
      tmid: player.tmid,
    });

    let note = '';
    try {
      const audit = await this.options.registrationEvents.onUnregistered(result.player, actorDiscordId);
      if (audit.posted) note += '\nA public unregistration record was posted.';
      if (audit.warning) note += `\n${audit.warning}`;
    } catch (error) {
      console.error('Restricted unregistration Discord audit failed', error);
      note += '\nThe player record was removed, but the public unregistration message or Discord role update failed.';
    }

    const nextTmid = Number.isSafeInteger(result.nextTmidNumber)
      ? `\nNext assignable TMID: **TM${result.nextTmidNumber}**.`
      : '';
    return `Player unregistered.${nextTmid}\n\n${formatPlayer(result.player)}${note}`;
  }

  private async refreshPlayer(actorDiscordId: string, player: PlayerRecord): Promise<PlayerRecord> {
    const targetUser = await this.client.users.fetch(player.discordId).catch(() => null);
    const refreshed = await this.playerRegistry.register({
      actorDiscordId,
      discordId: player.discordId,
      discordName: targetUser ? discordDisplayName(targetUser) : player.discordName,
      tmioLink: player.tmioLink,
    });
    return refreshed.player;
  }

  private async performNickname(actorDiscordId: string, player: PlayerRecord): Promise<string> {
    const refreshed = await this.refreshPlayer(actorDiscordId, player);
    const nickname = await this.options.registrationEvents.syncNickname(refreshed);
    if (!nickname.nicknameUpdated) {
      return `Trackmania name refreshed to **${refreshed.tmName}**, but the Discord nickname was not updated.\n${nickname.warning ?? 'Nickname sync failed.'}`;
    }
    const note = nickname.warning ? `\n${nickname.warning}` : '';
    return `Discord nickname synced to **${nickname.nickname}** from the current Trackmania name.${note}`;
  }

  private async performSync(actorDiscordId: string, player: PlayerRecord): Promise<string> {
    const refreshed = await this.refreshPlayer(actorDiscordId, player);
    try {
      const audit = await this.options.registrationEvents.onRegistered(refreshed, actorDiscordId, false);
      const checks = [
        `Player record: refreshed`,
        `Registered role: ${audit.roleUpdated ? 'synced' : 'not updated'}`,
        `Discord nickname: ${audit.nicknameUpdated ? `synced to ${refreshed.tmName}` : 'not updated'}`,
      ];
      if (audit.warning) checks.push(`Note: ${audit.warning}`);
      return `**Player Sync Complete — ${refreshed.tmid}**\n${checks.join('\n')}`;
    } catch (error) {
      console.error('Player Discord sync failed', error);
      return `Player record refreshed for **${refreshed.tmid}**, but Discord role/nickname repair failed.`;
    }
  }

  private async performSetNextTmid(actorDiscordId: string, nextTmidNumber: number): Promise<string> {
    const result = await this.playerRegistry.setNextTmid({ actorDiscordId, nextTmidNumber });
    return `Next TMID set to **TM${result.nextTmidNumber}**.`;
  }

  private async performTargetCommand(
    command: GuidedCommand,
    actorDiscordId: string,
    rawTarget: string,
  ): Promise<string> {
    if (command === 'access') {
      const discordId = parseDiscordId(rawTarget);
      if (!discordId) return 'Select or provide a valid Discord user.';
      return this.accessSummary(discordId);
    }

    if (command === 'tmid' || command === 'register') {
      return 'That command does not use a player target.';
    }

    const player = await this.playerFromTarget(rawTarget);
    if (!player) return 'No registered player was found.';

    if (command === 'unregister') return this.performUnregister(actorDiscordId, player);
    if (command === 'nickname') return this.performNickname(actorDiscordId, player);
    if (command === 'sync') return this.performSync(actorDiscordId, player);
    return formatPlayer(player);
  }

  private async accessSummary(discordUserId: string): Promise<string> {
    const available = await this.availableCommands(discordUserId);
    const categories = this.categories(available);
    const user = await this.client.users.fetch(discordUserId).catch(() => null);
    const label = user ? `${discordDisplayName(user)} (${discordUserId})` : discordUserId;
    return [
      `**Zenith Access — ${label}**`,
      `Categories: ${categories.length ? categories.join(', ') : 'None'}`,
      `Commands: ${available.length ? available.map((command) => `z.${command.name}`).join(', ') : 'None'}`,
    ].join('\n');
  }

  private async statusSummary(actorDiscordId: string): Promise<string> {
    let backend = 'unreachable';
    let registry = 'unreachable';
    try {
      const health = await this.playerRegistry.health();
      backend = health.status === 'ok' ? `online${health.leagueId ? ` (${health.leagueId})` : ''}` : `responded (${health.status})`;
    } catch {
      backend = 'unreachable';
    }
    try {
      await this.playerRegistry.getByDiscordId(actorDiscordId);
      registry = 'reachable';
    } catch {
      registry = 'unreachable';
    }

    const discord = await this.options.registrationEvents.status();
    const mark = (value: boolean) => value ? 'OK' : 'ISSUE';
    return [
      '**Zenith OPS Status**',
      `Bot: ${this.client.isReady() ? 'online' : 'not ready'}`,
      `Backend: ${backend}`,
      `Player registry: ${registry}`,
      `League server: ${mark(discord.leagueGuildAvailable)}`,
      `Registration channel: ${mark(discord.logChannelAvailable)}`,
      `Registered-player role: ${mark(discord.registeredRoleAvailable)}`,
      `Manage Roles permission: ${mark(discord.canManageRoles)}`,
      `Registered role hierarchy: ${mark(discord.registeredRoleManageable)}`,
      `Manage Nicknames permission: ${mark(discord.canManageNicknames)}`,
      `Staff server: ${mark(discord.staffGuildAvailable)}`,
      `Staff manager roles: ${discord.managerRolesAvailable}/${discord.managerRolesConfigured} available`,
    ].join('\n');
  }

  private async register(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'How do you want to identify the player you are registering?',
        components: [this.registerTargetMethodRow(message.author.id)],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length < 2 || args.length > 3) {
      await message.reply('Usage: `z.register <@user|discord-id> <tmio-link> [next|TM<number>]`, or run `z.register` by itself for the guided menu.');
      return;
    }

    const targetUser = await this.userFromTarget(args[0]);
    if (!targetUser) {
      await message.reply('I could not resolve that Discord account. Run `z.register` by itself to use the manual Discord ID fallback.');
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

    await message.reply(await this.performRegister(
      message.author.id,
      { id: targetUser.id, name: discordDisplayName(targetUser) },
      args[1],
      tmidNumber,
    ));
  }

  private async unregister(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'Who do you want to unregister?',
        components: [this.targetKindRow('unregister', message.author.id, ['self', 'user', 'tmid'])],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length !== 1) {
      await message.reply('Usage: `z.unregister <@user|discord-id|TM<number>>`, or run `z.unregister` by itself for the guided menu.');
      return;
    }
    const player = await this.playerFromTarget(args[0]);
    if (!player) {
      await message.reply('No registered player was found.');
      return;
    }
    await message.reply(await this.performUnregister(message.author.id, player));
  }

  private async nickname(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'Whose Trackmania/Discord nickname do you want to refresh?',
        components: [this.targetKindRow('nickname', message.author.id, ['self', 'user', 'tmid'])],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length !== 1) {
      await message.reply('Usage: `z.nickname <@user|discord-id|TM<number>>`, or run `z.nickname` by itself for the guided menu.');
      return;
    }
    const player = await this.playerFromTarget(args[0]);
    if (!player) {
      await message.reply('No registered player was found.');
      return;
    }
    await message.reply(await this.performNickname(message.author.id, player));
  }

  private async sync(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'Whose Zenith player/Discord state do you want to repair?',
        components: [this.targetKindRow('sync', message.author.id, ['self', 'user', 'tmid'])],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length !== 1) {
      await message.reply('Usage: `z.sync <@user|discord-id|TM<number>>`, or run `z.sync` by itself for the guided menu.');
      return;
    }
    const player = await this.playerFromTarget(args[0]);
    if (!player) {
      await message.reply('No registered player was found.');
      return;
    }
    await message.reply(await this.performSync(message.author.id, player));
  }

  private async player(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'Which player record do you want to view?',
        components: [this.targetKindRow('player', message.author.id, ['self', 'user', 'tmid'])],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length !== 1) {
      await message.reply('Usage: `z.player <@user|discord-id|TM<number>>`, or run `z.player` by itself for the guided menu.');
      return;
    }
    const player = await this.playerFromTarget(args[0]);
    await message.reply(player ? formatPlayer(player) : 'No registered player was found.');
  }

  private async access(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'Whose Zenith command access do you want to inspect?',
        components: [this.targetKindRow('access', message.author.id, ['self', 'user'])],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length !== 1) {
      await message.reply('Usage: `z.access <@user|discord-id>`, or run `z.access` by itself for the guided menu.');
      return;
    }
    const discordId = parseDiscordId(args[0]);
    if (!discordId) {
      await message.reply('Select or provide a valid Discord user.');
      return;
    }
    await message.reply(await this.accessSummary(discordId));
  }

  private async status(message: Message, args: string[]): Promise<void> {
    if (args.length !== 0) {
      await message.reply('Usage: `z.status`');
      return;
    }
    await message.reply(await this.statusSummary(message.author.id));
  }

  private async tmid(message: Message, args: string[]): Promise<void> {
    if (args.length === 0) {
      await message.reply({
        content: 'Which TMID action do you want?',
        components: [this.tmidOperationRow(message.author.id)],
        allowedMentions: { repliedUser: false },
      });
      return;
    }
    if (args.length !== 2 || args[0].toLowerCase() !== 'set-next') {
      await message.reply('Usage: `z.tmid set-next <number>`, or run `z.tmid` by itself for the guided menu.');
      return;
    }

    const nextTmidNumber = Number(args[1]);
    if (!Number.isSafeInteger(nextTmidNumber) || nextTmidNumber < 1) {
      await message.reply('The next TMID must be a positive whole number.');
      return;
    }
    await message.reply(await this.performSetNextTmid(message.author.id, nextTmidNumber));
  }
}
