import { REST, Routes } from 'discord.js';
import { commandDefinitions } from '../src/discord/commands.js';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const token = requiredEnv('DISCORD_TOKEN');
const applicationId = requiredEnv('DISCORD_APPLICATION_ID');
const guildId = process.env.DISCORD_GUILD_ID?.trim() ?? '';
const rest = new REST({ version: '10' }).setToken(token);

if (guildId) {
  await rest.put(Routes.applicationGuildCommands(applicationId, guildId), {
    body: commandDefinitions,
  });
  console.log(`Deployed ${commandDefinitions.length} Zenith OPS command(s) to guild ${guildId}.`);
} else {
  await rest.put(Routes.applicationCommands(applicationId), {
    body: commandDefinitions,
  });
  console.log(`Deployed ${commandDefinitions.length} Zenith OPS command(s) globally.`);
}
