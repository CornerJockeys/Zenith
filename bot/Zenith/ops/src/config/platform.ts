import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface PlayerRegistrationDiscordConfig {
  logGuildId: string;
  logChannelId: string;
  registeredRoleId: string;
  managerGuildId: string;
  managerRoleIds: string[];
}

interface PlatformConfigFile {
  backend?: {
    apiBaseUrl?: string;
  };
  discord?: {
    playerRegistration?: Partial<PlayerRegistrationDiscordConfig>;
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
