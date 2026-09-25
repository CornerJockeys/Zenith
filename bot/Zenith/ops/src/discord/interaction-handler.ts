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
    case 'player_registration_not_configured':
      return 'Player registration is not configured on the backend yet.';
    case 'player_registry_unavailable':
      return 'The player registry is temporarily unavailable.';
    case 'unauthorized':
      return 'The OPS bot is not authorized to register players.';
    default:
      return `Registration failed (${error.code}).`;
  }
}

export class InteractionHandler {
  constructor(private readonly playerRegistry: PlayerRegistryApi) {}

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    if (interaction.commandName !== 'player') return;

    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'register') {
      await this.handleRegister(interaction);
      return;
    }
    if (subcommand === 'show') {
      await this.handleShow(interaction);
    }
  }

  private async handleRegister(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    const tmioLink = interaction.options.getString('tmio', true);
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

    let discordId: string;
    let discordName: string;

    if (manualDiscordId) {
      if (!/^\d{5,32}$/.test(manualDiscordId)) {
        await interaction.editReply('The supplied Discord ID is not valid.');
        return;
      }
      discordId = manualDiscordId;
      discordName = manualDiscordName;
    } else {
      const target = selectedUser ?? interaction.user;
      discordId = target.id;
      discordName = discordDisplayName(target);
    }

    if (discordId !== interaction.user.id && !canManageOtherPlayers(interaction)) {
      await interaction.editReply(
        'You can register yourself. Registering another player currently requires Manage Server or Administrator permission.',
      );
      return;
    }

    try {
      const result = await this.playerRegistry.register({
        actorDiscordId: interaction.user.id,
        discordId,
        discordName,
        tmioLink,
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
