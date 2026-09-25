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
  discord?: {
    playerRegistration?: Partial<PlayerRegistrationDiscordConfig>;
  };
}

function snowflake(value: unknown, name: string): string {
  const normalized = String(value ?? '').trim();
  if (!/^\d{5,32}$/.test(normalized)) {
    throw new Error(`Invalid ${name} in Zenith platform config`);
  }
  return normalized;
}

export async function loadPlayerRegistrationDiscordConfig(): Promise<PlayerRegistrationDiscordConfig> {
  const platformPath = path.resolve(
    process.cwd(),
    '../../../config/leagues/Zenith/platform.json',
  );
  const platform = JSON.parse(await readFile(platformPath, 'utf8')) as PlatformConfigFile;
  const config = platform.discord?.playerRegistration;
  if (!config) {
    throw new Error(`Missing discord.playerRegistration in ${platformPath}`);
  }

  const managerRoleIds = Array.isArray(config.managerRoleIds)
    ? config.managerRoleIds.map((roleId) => snowflake(roleId, 'managerRoleIds entry'))
    : [];
  if (managerRoleIds.length === 0) {
    throw new Error(`At least one playerRegistration.managerRoleIds entry is required in ${platformPath}`);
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
