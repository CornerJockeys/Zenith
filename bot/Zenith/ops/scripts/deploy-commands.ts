import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { REST, Routes } from 'discord.js';
import { commandDefinitions } from '../src/discord/commands.js';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

interface PlatformConfig {
  discord?: {
    applicationId?: string;
    guildIds?: string[];
  };
}

const token = requiredEnv('DISCORD_TOKEN');
const platformPath = path.resolve(
  process.cwd(),
  '../../../config/leagues/Zenith/platform.json',
);
const platform = JSON.parse(await readFile(platformPath, 'utf8')) as PlatformConfig;
const applicationId = String(platform.discord?.applicationId ?? '').trim();
const guildIds = Array.isArray(platform.discord?.guildIds)
  ? platform.discord.guildIds
      .map((guildId) => String(guildId).trim())
      .filter((guildId) => /^\d{5,32}$/.test(guildId))
  : [];

if (!/^\d{5,32}$/.test(applicationId)) {
  throw new Error(`Invalid Discord applicationId in ${platformPath}`);
}
if (guildIds.length === 0) {
  throw new Error(`No Discord guildIds configured in ${platformPath}`);
}

const rest = new REST({ version: '10' }).setToken(token);

for (const guildId of guildIds) {
  await rest.put(Routes.applicationGuildCommands(applicationId, guildId), {
    body: commandDefinitions,
  });
  console.log(
    `Deployed ${commandDefinitions.length} Zenith OPS command(s) to guild ${guildId}.`,
  );
}
