import {
  Client,
  type Guild,
  type GuildMember,
  type TextChannel,
} from 'discord.js';
import type { PlayerRegistrationDiscordConfig } from '../config/platform.js';
import type { PlayerRecord } from '../integrations/player-registry-api.js';

export interface PlayerRegistrationAuditResult {
  posted: boolean;
  memberPresent: boolean;
  roleUpdated: boolean;
  warning?: string;
}

export interface PlayerRegistrationEvents {
  onRegistered(
    player: PlayerRecord,
    actorDiscordId: string,
    announce: boolean,
  ): Promise<PlayerRegistrationAuditResult>;
  onUnregistered(
    player: PlayerRecord,
    actorDiscordId: string,
  ): Promise<PlayerRegistrationAuditResult>;
}

function errorCode(error: unknown): number | string | undefined {
  return (error as { code?: number | string; status?: number })?.code ??
    (error as { status?: number })?.status;
}

export class DiscordPlayerRegistrationAudit implements PlayerRegistrationEvents {
  constructor(
    private readonly client: Client,
    private readonly config: PlayerRegistrationDiscordConfig,
  ) {}

  private guild(): Guild {
    const guild = this.client.guilds.cache.get(this.config.logGuildId);
    if (!guild) {
      throw new Error(`Registration log guild ${this.config.logGuildId} is not available`);
    }
    return guild;
  }

  private async logChannel(guild: Guild): Promise<TextChannel> {
    const channel = await guild.channels.fetch(this.config.logChannelId);
    if (!channel || !channel.isTextBased() || !('send' in channel)) {
      throw new Error(`Registration log channel ${this.config.logChannelId} is not sendable`);
    }
    return channel as TextChannel;
  }

  private async member(guild: Guild, discordId: string): Promise<GuildMember | null> {
    try {
      return await guild.members.fetch(discordId);
    } catch (error) {
      const code = errorCode(error);
      if (code === 10007 || code === 10013 || code === 404) return null;
      throw error;
    }
  }

  async onRegistered(
    player: PlayerRecord,
    actorDiscordId: string,
    announce: boolean,
  ): Promise<PlayerRegistrationAuditResult> {
    const guild = this.guild();
    const channel = await this.logChannel(guild);
    const member = await this.member(guild, player.discordId);
    let roleUpdated = false;
    let warning = '';

    if (member) {
      try {
        if (!member.roles.cache.has(this.config.registeredRoleId)) {
          await member.roles.add(
            this.config.registeredRoleId,
            `Zenith player registration ${player.tmid}`,
          );
        }
        roleUpdated = true;
      } catch (error) {
        warning = `Registration succeeded, but the registered-player role could not be assigned (${String(
          (error as Error)?.message ?? error,
        )}).`;
      }
    } else {
      warning = 'Player is not currently in the registration server, so no Discord role was assigned.';
    }

    if (announce) {
      const playerLine = member
        ? `<@${player.discordId}>`
        : `${player.discordName} (${player.discordId})`;
      const content = [
        '**Player Registered**',
        `Player: ${playerLine}`,
        `TMID: **${player.tmid}**`,
        `Trackmania: **${player.tmName}**`,
        `TMIO: ${player.tmioLink}`,
        `TM Account ID: \`${player.tmAccountId}\``,
        `Registered by: <@${actorDiscordId}>`,
        warning ? `Note: ${warning}` : 'Registration role assigned.',
      ].join('\n');

      await channel.send({
        content,
        allowedMentions: member
          ? { users: [player.discordId] }
          : { parse: [] },
      });
    }

    return {
      posted: announce,
      memberPresent: Boolean(member),
      roleUpdated,
      ...(warning ? { warning } : {}),
    };
  }

  async onUnregistered(
    player: PlayerRecord,
    actorDiscordId: string,
  ): Promise<PlayerRegistrationAuditResult> {
    const guild = this.guild();
    const channel = await this.logChannel(guild);
    const member = await this.member(guild, player.discordId);
    let roleUpdated = false;
    let warning = '';

    if (member) {
      try {
        if (member.roles.cache.has(this.config.registeredRoleId)) {
          await member.roles.remove(
            this.config.registeredRoleId,
            `Zenith player unregistration ${player.tmid}`,
          );
        }
        roleUpdated = true;
      } catch (error) {
        warning = `Player record was removed, but the registered-player role could not be removed (${String(
          (error as Error)?.message ?? error,
        )}).`;
      }
    } else {
      warning = 'Player is not currently in the registration server; there was no Discord role to remove.';
    }

    const playerLine = member
      ? `<@${player.discordId}>`
      : `${player.discordName} (${player.discordId})`;
    const content = [
      '**Player Unregistered**',
      `Player: ${playerLine}`,
      `TMID: **${player.tmid}**`,
      `Trackmania: **${player.tmName}**`,
      `Unregistered by: <@${actorDiscordId}>`,
      ...(warning ? [`Note: ${warning}`] : []),
    ].join('\n');

    await channel.send({
      content,
      allowedMentions: { parse: [] },
    });

    return {
      posted: true,
      memberPresent: Boolean(member),
      roleUpdated,
      ...(warning ? { warning } : {}),
    };
  }
}
