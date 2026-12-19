import {
  Client,
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type TextChannel,
} from 'discord.js';
import type { PlayerRegistrationDiscordConfig } from '../config/platform.js';
import type { PlayerRecord } from '../integrations/player-registry-api.js';
import type {OpsServiceChannelResolver} from './service-channel-resolver.js';

export interface PlayerRegistrationAuditResult {
  posted: boolean;
  memberPresent: boolean;
  roleUpdated: boolean;
  nicknameUpdated: boolean;
  warning?: string;
}

export interface PlayerNicknameSyncResult {
  memberPresent: boolean;
  nicknameUpdated: boolean;
  nickname: string;
  warning?: string;
}

export interface PlayerDiscordStatus {
  leagueGuildAvailable: boolean;
  logChannelAvailable: boolean;
  registeredRoleAvailable: boolean;
  staffGuildAvailable: boolean;
  managerRolesAvailable: number;
  managerRolesConfigured: number;
  canManageRoles: boolean;
  canManageNicknames: boolean;
  registeredRoleManageable: boolean;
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
  syncNickname(player: PlayerRecord): Promise<PlayerNicknameSyncResult>;
  status(): Promise<PlayerDiscordStatus>;
}

function errorCode(error: unknown): number | string | undefined {
  return (error as { code?: number | string; status?: number })?.code ??
    (error as { status?: number })?.status;
}

function discordNickname(tmName: string): string {
  return Array.from(tmName.trim()).slice(0, 32).join('');
}

function appendWarning(current: string, next: string): string {
  return current ? `${current} ${next}` : next;
}

export class DiscordPlayerRegistrationAudit implements PlayerRegistrationEvents {
  constructor(
    private readonly client: Client,
    private readonly config: PlayerRegistrationDiscordConfig,
    private readonly destinations?:OpsServiceChannelResolver,
  ) {}

  private guild(): Guild {
    const guild = this.client.guilds.cache.get(this.config.logGuildId);
    if (!guild) {
      throw new Error(`Registration log guild ${this.config.logGuildId} is not available`);
    }
    return guild;
  }

  private async logChannel(guild: Guild): Promise<TextChannel|null> {
    if(this.destinations)return this.destinations.resolve(guild,'registration_log',this.config.logChannelId);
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

  async status(): Promise<PlayerDiscordStatus> {
    const leagueGuild =
      this.client.guilds.cache.get(this.config.logGuildId) ??
      (await this.client.guilds.fetch(this.config.logGuildId).catch(() => null));
    const staffGuild =
      this.client.guilds.cache.get(this.config.managerGuildId) ??
      (await this.client.guilds.fetch(this.config.managerGuildId).catch(() => null));

    const channel = leagueGuild
      ? await this.logChannel(leagueGuild).catch(() => null)
      : null;
    const role = leagueGuild
      ? await leagueGuild.roles.fetch(this.config.registeredRoleId).catch(() => null)
      : null;
    const me = leagueGuild
      ? leagueGuild.members.me ?? (await leagueGuild.members.fetchMe().catch(() => null))
      : null;

    let managerRolesAvailable = 0;
    if (staffGuild) {
      const roles = await Promise.all(
        this.config.managerRoleIds.map((roleId) =>
          staffGuild.roles.fetch(roleId).catch(() => null),
        ),
      );
      managerRolesAvailable = roles.filter(Boolean).length;
    }

    return {
      leagueGuildAvailable: Boolean(leagueGuild),
      logChannelAvailable: Boolean(channel?.isTextBased() && 'send' in channel),
      registeredRoleAvailable: Boolean(role),
      staffGuildAvailable: Boolean(staffGuild),
      managerRolesAvailable,
      managerRolesConfigured: this.config.managerRoleIds.length,
      canManageRoles: Boolean(me?.permissions.has(PermissionFlagsBits.ManageRoles)),
      canManageNicknames: Boolean(me?.permissions.has(PermissionFlagsBits.ManageNicknames)),
      registeredRoleManageable: Boolean(
        me && role && me.roles.highest.comparePositionTo(role) > 0,
      ),
    };
  }

  private async syncMemberNickname(
    member: GuildMember,
    player: PlayerRecord,
  ): Promise<PlayerNicknameSyncResult> {
    const nickname = discordNickname(player.tmName);
    if (!nickname) {
      return {
        memberPresent: true,
        nicknameUpdated: false,
        nickname,
        warning: 'Trackmania returned an empty display name, so the Discord nickname was not changed.',
      };
    }

    try {
      if (member.nickname !== nickname) {
        await member.setNickname(nickname, `Zenith Trackmania name sync ${player.tmid}`);
      }
      const truncated = nickname !== player.tmName.trim();
      return {
        memberPresent: true,
        nicknameUpdated: true,
        nickname,
        ...(truncated
          ? { warning: 'The Trackmania name exceeded Discord’s 32-character nickname limit and was shortened.' }
          : {}),
      };
    } catch (error) {
      return {
        memberPresent: true,
        nicknameUpdated: false,
        nickname,
        warning: `Discord nickname could not be updated (${String(
          (error as Error)?.message ?? error,
        )}).`,
      };
    }
  }

  async syncNickname(player: PlayerRecord): Promise<PlayerNicknameSyncResult> {
    const guild = this.guild();
    const member = await this.member(guild, player.discordId);
    const nickname = discordNickname(player.tmName);
    if (!member) {
      return {
        memberPresent: false,
        nicknameUpdated: false,
        nickname,
        warning: 'Player is not currently in the league server, so their Discord nickname could not be updated.',
      };
    }
    return this.syncMemberNickname(member, player);
  }

  async onRegistered(
    player: PlayerRecord,
    actorDiscordId: string,
    announce: boolean,
  ): Promise<PlayerRegistrationAuditResult> {
    const guild = this.guild();
    const member = await this.member(guild, player.discordId);
    let roleUpdated = false;
    let nicknameUpdated = false;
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
        warning = appendWarning(
          warning,
          `Registration succeeded, but the registered-player role could not be assigned (${String(
            (error as Error)?.message ?? error,
          )}).`,
        );
      }

      const nicknameResult = await this.syncMemberNickname(member, player);
      nicknameUpdated = nicknameResult.nicknameUpdated;
      if (nicknameResult.warning) {
        warning = appendWarning(warning, nicknameResult.warning);
      }
    } else {
      warning = 'Player is not currently in the league server, so no Discord role or nickname was updated.';
    }

    let posted = false;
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
        warning
          ? `Note: ${warning}`
          : 'Registration role assigned and Discord nickname synced to the Trackmania name.',
      ].join('\n');

      try {
        const channel=await this.logChannel(guild);
        if(channel){await channel.send({content,allowedMentions:member?{users:[player.discordId]}:{parse:[]}});posted=true;}
      } catch { warning=appendWarning(warning,'Registration log delivery was not confirmed.'); }
    }

    return {
      posted,
      memberPresent: Boolean(member),
      roleUpdated,
      nicknameUpdated,
      ...(warning ? { warning } : {}),
    };
  }

  async onUnregistered(
    player: PlayerRecord,
    actorDiscordId: string,
  ): Promise<PlayerRegistrationAuditResult> {
    const guild = this.guild();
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

    let posted=false;
    try {
      const channel=await this.logChannel(guild);
      if(channel){await channel.send({content,allowedMentions:{parse:[]}});posted=true;}
    } catch { warning=appendWarning(warning,'Unregistration log delivery was not confirmed.'); }

    return {
      posted,
      memberPresent: Boolean(member),
      roleUpdated,
      nicknameUpdated: false,
      ...(warning ? { warning } : {}),
    };
  }
}
