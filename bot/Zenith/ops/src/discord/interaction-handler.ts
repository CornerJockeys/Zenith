import {
  ChatInputCommandInteraction,
  PermissionsBitField,
  type User,
} from 'discord.js';
import {
  PlayerRegistryApi,
  PlayerRegistryApiError,
  type PlayerRecord,
} from '../integrations/player-registry-api.js';

function discordDisplayName(user: User): string {
  return user.globalName?.trim() || user.username;
}

function canManageOtherPlayers(interaction: ChatInputCommandInteraction): boolean {
  return Boolean(
    interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator) ||
      interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild),
  );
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
    case 'invalid_tmio_link':
      return 'That is not a valid Trackmania.io player profile link.';
    case 'tmio_player_not_found':
      return 'Trackmania.io could not find that player.';
    case 'tmio_unavailable':
    case 'tmio_invalid_response':
      return 'Trackmania.io could not be reached or returned an invalid response. Try again shortly.';
    case 'discord_already_registered':
      return error.player
        ? `That Discord account is already registered as ${error.player.tmid}.\n${formatPlayer(error.player)}`
        : 'That Discord account is already registered.';
    case 'tm_account_already_registered':
      return error.player
        ? `That Trackmania account is already registered as ${error.player.tmid}.\n${formatPlayer(error.player)}`
        : 'That Trackmania account is already registered.';
    case 'player_not_found':
      return 'No registered player was found.';
    case 'invalid_next_tmid':
      return 'The next TMID must be a positive whole number.';
    case 'next_tmid_conflicts_with_active_players':
      return error.minimumNextTmidNumber
        ? `The next TMID cannot be set that low while higher TMIDs are still active. The minimum safe value is TM${error.minimumNextTmidNumber}.`
        : 'The next TMID cannot be set that low while higher TMIDs are still active.';
    case 'player_registration_not_configured':
      return 'Player record changes are not configured on the backend yet.';
    case 'player_registry_unavailable':
      return 'The player registry is temporarily unavailable.';
    case 'unauthorized':
      return 'The OPS bot is not authorized to modify player records.';
    default:
      return `Player operation failed (${error.code}).`;
  }
}

export class InteractionHandler {
  constructor(private readonly playerRegistry: PlayerRegistryApi) {}

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    if (interaction.commandName !== 'player') return;

    const group = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand();

    if (group === 'register') {
      await this.handleRegister(interaction, subcommand === 'self' ? 'self' : 'other');
      return;
    }
    if (group === 'unregister') {
      await this.handleUnregister(interaction, subcommand === 'self' ? 'self' : 'other');
      return;
    }
    if (group === 'tmid' && subcommand === 'set-next') {
      await this.handleSetNextTmid(interaction);
      return;
    }
    if (!group && subcommand === 'show') {
      await this.handleShow(interaction);
    }
  }

  private async handleRegister(
    interaction: ChatInputCommandInteraction,
    targetMode: 'self' | 'other',
  ): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tmioLink = interaction.options.getString('tmio', true);

    if (targetMode === 'self') {
      await this.registerPlayer(interaction, {
        discordId: interaction.user.id,
        discordName: discordDisplayName(interaction.user),
        tmioLink,
      });
      return;
    }

    if (!canManageOtherPlayers(interaction)) {
      await interaction.editReply(
        'Registering another player currently requires Manage Server or Administrator permission.',
      );
      return;
    }

    const selectedUser = interaction.options.getUser('user');
    const manualDiscordId = interaction.options.getString('discord_id')?.trim() ?? '';
    const manualDiscordName = interaction.options.getString('discord_name')?.trim() ?? '';

    if (selectedUser && (manualDiscordId || manualDiscordName)) {
      await interaction.editReply(
        'Use either the `user` option or the manual `discord_id` + `discord_name` fields, not both.',
      );
      return;
    }

    if ((manualDiscordId && !manualDiscordName) || (!manualDiscordId && manualDiscordName)) {
      await interaction.editReply(
        'Manual registration requires both `discord_id` and `discord_name`.',
      );
      return;
    }

    if (!selectedUser && !manualDiscordId) {
      await interaction.editReply(
        'Select their Discord `user`, or provide both `discord_id` and `discord_name`.',
      );
      return;
    }

    if (manualDiscordId && !/^\d{5,32}$/.test(manualDiscordId)) {
      await interaction.editReply('The supplied Discord ID is not valid.');
      return;
    }

    const discordId = selectedUser?.id ?? manualDiscordId;
    const discordName = selectedUser
      ? discordDisplayName(selectedUser)
      : manualDiscordName;

    await this.registerPlayer(interaction, { discordId, discordName, tmioLink });
  }

  private async registerPlayer(
    interaction: ChatInputCommandInteraction,
    target: { discordId: string; discordName: string; tmioLink: string },
  ): Promise<void> {
    try {
      const result = await this.playerRegistry.register({
        actorDiscordId: interaction.user.id,
        ...target,
      });

      await interaction.editReply(
        `${result.created ? 'Player registered.' : 'Player was already registered; names were refreshed.'}\n\n${formatPlayer(result.player)}`,
      );
    } catch (error) {
      if (error instanceof PlayerRegistryApiError) {
        await interaction.editReply(friendlyApiError(error));
        return;
      }
      console.error('Unexpected player registration error', error);
      await interaction.editReply('Player registration failed unexpectedly.');
    }
  }

  private async handleUnregister(
    interaction: ChatInputCommandInteraction,
    targetMode: 'self' | 'other',
  ): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    let player: PlayerRecord | null = null;

    try {
      if (targetMode === 'self') {
        player = await this.playerRegistry.getByDiscordId(interaction.user.id);
      } else {
        if (!canManageOtherPlayers(interaction)) {
          await interaction.editReply(
            'Unregistering another player currently requires Manage Server or Administrator permission.',
          );
          return;
        }

        const selectedUser = interaction.options.getUser('user');
        const tmid = interaction.options.getString('tmid')?.trim() ?? '';

        if (selectedUser && tmid) {
          await interaction.editReply('Choose either `user` or `tmid`, not both.');
          return;
        }
        if (!selectedUser && !tmid) {
          await interaction.editReply('Select their Discord `user` or provide their `tmid`.');
          return;
        }
        player = tmid
          ? await this.playerRegistry.getByTmid(tmid)
          : await this.playerRegistry.getByDiscordId(selectedUser!.id);
      }

      if (!player) {
        await interaction.editReply('No registered player was found.');
        return;
      }

      const result = await this.playerRegistry.unregister({
        actorDiscordId: interaction.user.id,
        tmid: player.tmid,
      });

      const nextTmidLine = Number.isSafeInteger(result.nextTmidNumber)
        ? `\nNext assignable TMID: **TM${result.nextTmidNumber}**.`
        : '';
      await interaction.editReply(
        `Player unregistered.${nextTmidLine}\n\n${formatPlayer(result.player)}`,
      );
    } catch (error) {
      if (error instanceof PlayerRegistryApiError) {
        await interaction.editReply(friendlyApiError(error));
        return;
      }
      console.error('Unexpected player unregister error', error);
      await interaction.editReply('Player unregister failed unexpectedly.');
    }
  }

  private async handleSetNextTmid(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    if (!canManageOtherPlayers(interaction)) {
      await interaction.editReply(
        'Changing TMID assignment currently requires Manage Server or Administrator permission.',
      );
      return;
    }

    const nextTmidNumber = interaction.options.getInteger('number', true);

    try {
      const result = await this.playerRegistry.setNextTmid({
        actorDiscordId: interaction.user.id,
        nextTmidNumber,
      });
      await interaction.editReply(`Next TMID set to **TM${result.nextTmidNumber}**.`);
    } catch (error) {
      if (error instanceof PlayerRegistryApiError) {
        await interaction.editReply(friendlyApiError(error));
        return;
      }
      console.error('Unexpected TMID sequence update error', error);
      await interaction.editReply('TMID sequence update failed unexpectedly.');
    }
  }

  private async handleShow(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const selectedUser = interaction.options.getUser('user');
    const tmid = interaction.options.getString('tmid')?.trim() ?? '';

    if (selectedUser && tmid) {
      await interaction.editReply('Choose either `user` or `tmid`, not both.');
      return;
    }

    try {
      const player = tmid
        ? await this.playerRegistry.getByTmid(tmid)
        : await this.playerRegistry.getByDiscordId((selectedUser ?? interaction.user).id);

      if (!player) {
        await interaction.editReply('No registered player was found.');
        return;
      }

      await interaction.editReply(formatPlayer(player));
    } catch (error) {
      if (error instanceof PlayerRegistryApiError) {
        await interaction.editReply(`Player lookup failed (${error.code}).`);
        return;
      }
      console.error('Unexpected player lookup error', error);
      await interaction.editReply('Player lookup failed unexpectedly.');
    }
  }
}
