import { ChatInputCommandInteraction, type User } from 'discord.js';
import type { PlayerRegistrationEvents } from './player-registration-audit.js';
import {
  PlayerRegistryApi,
  PlayerRegistryApiError,
  type PlayerRecord,
} from '../integrations/player-registry-api.js';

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
    case 'season_registration_review_required':
    case 'admission_required': return 'Submit Season Registration in the Zenith Activity for staff approval.';
    case 'registration_membership_banned': return 'This player is not eligible for registration. Contact league staff.';
    case 'admission_account_mismatch': return 'The supplied Trackmania account differs from the linked Zenith identity.';
    case 'admission_identity_conflict': return 'The accepted application and existing player identity need staff review before registration.';
    case 'player_registration_not_configured': return 'Player record changes are not configured on the backend yet.';
    case 'player_registry_unavailable': return 'The player registry is temporarily unavailable.';
    case 'unauthorized': return 'The OPS bot is not authorized to modify player records.';
    default: return `Player operation failed (${error.code}).`;
  }
}

export interface PlayerInteractionHandlerOptions {
  isManager?: (discordUserId: string) => Promise<boolean>;
  registrationEvents?: PlayerRegistrationEvents;
}

export class PlayerInteractionHandler {
  private readonly isManagerCheck: (discordUserId: string) => Promise<boolean>;
  private readonly registrationEvents?: PlayerRegistrationEvents;

  constructor(
    private readonly playerRegistry: PlayerRegistryApi,
    options: PlayerInteractionHandlerOptions = {},
  ) {
    this.isManagerCheck = options.isManager ?? (async () => false);
    this.registrationEvents = options.registrationEvents;
  }

  private isManager(interaction: ChatInputCommandInteraction): Promise<boolean> {
    return this.isManagerCheck(interaction.user.id);
  }

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    if (interaction.commandName !== 'player') return;
    const group = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand();

    if (group === 'register') {
      await interaction.reply({ content: 'Open the Zenith Activity and use Season Registration to apply.', ephemeral: true });
      return;
    }
    if (group === 'unregister') return this.handleUnregister(interaction, subcommand === 'self');
    if (group === 'nickname') return this.handleNickname(interaction, subcommand === 'self');
    if (group === 'tmid' && subcommand === 'set-next') return this.handleSetNextTmid(interaction);
    if (!group && subcommand === 'show') return this.handleShow(interaction);
  }

  private async handleNickname(
    interaction: ChatInputCommandInteraction,
    self: boolean,
  ): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    if (!self && !(await this.isManager(interaction))) {
      await interaction.editReply('Updating another player’s nickname requires the Admin or Dev Team role in the Zenith staff server.');
      return;
    }

    try {
      let player: PlayerRecord | null;
      let refreshedDiscordName: string;

      if (self) {
        player = await this.playerRegistry.getByDiscordId(interaction.user.id);
        refreshedDiscordName = discordDisplayName(interaction.user);
      } else {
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
        refreshedDiscordName = selectedUser ? discordDisplayName(selectedUser) : player?.discordName ?? '';
      }

      if (!player) {
        await interaction.editReply('No registered player was found.');
        return;
      }

      const refreshed = await this.playerRegistry.register({
        actorDiscordId: interaction.user.id,
        discordId: player.discordId,
        discordName: refreshedDiscordName || player.discordName,
        tmioLink: player.tmioLink,
      });

      if (!this.registrationEvents) {
        await interaction.editReply(`Trackmania name refreshed to **${refreshed.player.tmName}**, but Discord nickname sync is not configured.`);
        return;
      }

      const nickname = await this.registrationEvents.syncNickname(refreshed.player);
      if (!nickname.nicknameUpdated) {
        await interaction.editReply(`Trackmania name refreshed to **${refreshed.player.tmName}**, but the Discord nickname was not updated.\n${nickname.warning ?? 'Nickname sync failed.'}`);
        return;
      }

      const note = nickname.warning ? `\n${nickname.warning}` : '';
      await interaction.editReply(`Discord nickname synced to **${nickname.nickname}** from the current Trackmania name.${note}`);
    } catch (error) {
      if (error instanceof PlayerRegistryApiError) {
        await interaction.editReply(friendlyApiError(error));
        return;
      }
      console.error('Unexpected player nickname sync error', error);
      await interaction.editReply('Player nickname sync failed unexpectedly.');
    }
  }

  private async handleUnregister(
    interaction: ChatInputCommandInteraction,
    self: boolean,
  ): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    if (!(await this.isManager(interaction))) {
      await interaction.editReply('Unregistering a player requires the Admin or Dev Team role in the Zenith staff server.');
      return;
    }

    try {
      let player: PlayerRecord | null;
      if (self) {
        player = await this.playerRegistry.getByDiscordId(interaction.user.id);
      } else {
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
        player = tmid ? await this.playerRegistry.getByTmid(tmid) : await this.playerRegistry.getByDiscordId(selectedUser!.id);
      }

      if (!player) {
        await interaction.editReply('No registered player was found.');
        return;
      }

      const result = await this.playerRegistry.unregister({ actorDiscordId: interaction.user.id, tmid: player.tmid });
      let discordNote = '';
      if (this.registrationEvents) {
        try {
          const audit = await this.registrationEvents.onUnregistered(result.player, interaction.user.id);
          if (audit.posted) discordNote = '\n\nA public unregistration record was posted.';
          if (audit.warning) discordNote += `\n${audit.warning}`;
        } catch (error) {
          console.error('Player unregistration Discord audit failed', error);
          discordNote = '\n\nThe player record was removed, but the public unregistration message or Discord role update failed.';
        }
      }

      const nextTmidLine = Number.isSafeInteger(result.nextTmidNumber)
        ? `\nNext assignable TMID: **TM${result.nextTmidNumber}**.`
        : '';
      await interaction.editReply(`Player unregistered.${nextTmidLine}\n\n${formatPlayer(result.player)}${discordNote}`);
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
    if (!(await this.isManager(interaction))) {
      await interaction.editReply('Changing TMID assignment requires the Admin or Dev Team role in the Zenith staff server.');
      return;
    }

    try {
      const result = await this.playerRegistry.setNextTmid({
        actorDiscordId: interaction.user.id,
        nextTmidNumber: interaction.options.getInteger('number', true),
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
