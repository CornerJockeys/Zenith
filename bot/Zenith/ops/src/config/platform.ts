import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface PlayerRegistrationDiscordConfig {
  logGuildId: string;
  logChannelId: string;
  registeredRoleId: string;
  managerGuildId: string;
  managerRoleIds: string[];
}

export interface TicketTagDiscordConfig {
  id: string;
  label: string;
  staffChannelId: string;
  staffRoleIds: string[];
}

export interface TicketingDiscordConfig {
  guildId: string;
  openChannelId: string;
  transcriptChannelId: string;
  staffGuildId: string;
  tags: TicketTagDiscordConfig[];
}

interface PlatformConfigFile {
  backend?: {
    apiBaseUrl?: string;
  };
  discord?: {
    playerRegistration?: Partial<PlayerRegistrationDiscordConfig>;
    ticketing?: Partial<TicketingDiscordConfig> & {
      tags?: Array<Partial<TicketTagDiscordConfig>>;
    };
  };
}

function platformPath(): string {
  return path.resolve(
    process.cwd(),
    '../../../config/leagues/Zenith/platform.json',
  );
}

async function readPlatformConfig(): Promise<{
  platform: PlatformConfigFile;
  path: string;
}> {
  const resolvedPath = platformPath();
  const platform = JSON.parse(await readFile(resolvedPath, 'utf8')) as PlatformConfigFile;
  return { platform, path: resolvedPath };
}

function snowflake(value: unknown, name: string): string {
  const normalized = String(value ?? '').trim();
  if (!/^\d{5,32}$/.test(normalized)) {
    throw new Error(`Invalid ${name} in Zenith platform config`);
  }
  return normalized;
}

function httpsUrl(value: unknown, name: string): string {
  const normalized = String(value ?? '').trim();
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`Invalid ${name} in Zenith platform config`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error(`Invalid ${name} in Zenith platform config`);
  }
  return normalized.replace(/\/$/, '');
}

function ticketTagId(value: unknown, name: string): string {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(normalized)) {
    throw new Error(`Invalid ${name} in Zenith platform config`);
  }
  return normalized;
}

function ticketTagLabel(value: unknown, name: string): string {
  const normalized = String(value ?? '').trim();
  if (!normalized || normalized.length > 80) {
    throw new Error(`Invalid ${name} in Zenith platform config`);
  }
  return normalized;
}

export async function loadZenithApiBaseUrl(): Promise<string> {
  const { platform } = await readPlatformConfig();
  return httpsUrl(platform.backend?.apiBaseUrl, 'backend.apiBaseUrl');
}

export async function loadPlayerRegistrationDiscordConfig(): Promise<PlayerRegistrationDiscordConfig> {
  const { platform, path: resolvedPath } = await readPlatformConfig();
  const config = platform.discord?.playerRegistration;
  if (!config) {
    throw new Error(`Missing discord.playerRegistration in ${resolvedPath}`);
  }

  const managerRoleIds = Array.isArray(config.managerRoleIds)
    ? config.managerRoleIds.map((roleId) => snowflake(roleId, 'managerRoleIds entry'))
    : [];
  if (managerRoleIds.length === 0) {
    throw new Error(`At least one playerRegistration.managerRoleIds entry is required in ${resolvedPath}`);
  }

  return {
    logGuildId: snowflake(config.logGuildId, 'playerRegistration.logGuildId'),
    logChannelId: snowflake(config.logChannelId, 'playerRegistration.logChannelId'),
    registeredRoleId: snowflake(
      config.registeredRoleId,
      'playerRegistration.registeredRoleId',
    ),
    managerGuildId: snowflake(
      config.managerGuildId,
      'playerRegistration.managerGuildId',
    ),
    managerRoleIds,
  };
}

export async function loadTicketingDiscordConfig(): Promise<TicketingDiscordConfig> {
  const { platform, path: resolvedPath } = await readPlatformConfig();
  const config = platform.discord?.ticketing;
  if (!config) {
    throw new Error(`Missing discord.ticketing in ${resolvedPath}`);
  }

  const rawTags = Array.isArray(config.tags) ? config.tags : [];
  if (rawTags.length === 0) {
    throw new Error(`At least one ticketing.tags entry is required in ${resolvedPath}`);
  }

  const seen = new Set<string>();
  const tags = rawTags.map((tag, index) => {
    const id = ticketTagId(tag.id, `ticketing.tags[${index}].id`);
    if (seen.has(id)) {
      throw new Error(`Duplicate ticketing tag ${id} in ${resolvedPath}`);
    }
    seen.add(id);

    const staffRoleIds = Array.isArray(tag.staffRoleIds)
      ? tag.staffRoleIds.map((roleId) =>
          snowflake(roleId, `ticketing.tags[${index}].staffRoleIds entry`),
        )
      : [];
    if (staffRoleIds.length === 0) {
      throw new Error(`At least one staff role is required for ticketing tag ${id}`);
    }

    return {
      id,
      label: ticketTagLabel(tag.label, `ticketing.tags[${index}].label`),
      staffChannelId: snowflake(
        tag.staffChannelId,
        `ticketing.tags[${index}].staffChannelId`,
      ),
      staffRoleIds,
    };
  });

  return {
    guildId: snowflake(config.guildId, 'ticketing.guildId'),
    openChannelId: snowflake(config.openChannelId, 'ticketing.openChannelId'),
    transcriptChannelId: snowflake(
      config.transcriptChannelId,
      'ticketing.transcriptChannelId',
    ),
    staffGuildId: snowflake(config.staffGuildId, 'ticketing.staffGuildId'),
    tags,
  };
}
