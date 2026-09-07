import { REST, Routes } from 'discord.js';
import { loadBotEnvironment } from '../src/config/env.js';
import { commandDefinitions } from '../src/discord/commands.js';

const env = loadBotEnvironment();
const rest = new REST({ version: '10' }).setToken(env.discordToken);

for (const guildId of env.discordGuildIds) {
  await rest.put(
    Routes.applicationGuildCommands(env.discordApplicationId, guildId),
    { body: commandDefinitions },
  );
  console.log(`Deployed ${commandDefinitions.length} guild commands to ${guildId}.`);
}

console.log(`Deployment complete for ${env.discordGuildIds.length} Discord guild(s).`);
