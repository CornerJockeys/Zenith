import { REST, Routes } from 'discord.js';
import { loadBotEnvironment } from '../src/config/env.js';
import { commandDefinitions } from '../src/discord/commands.js';

const env = loadBotEnvironment();
const rest = new REST({ version: '10' }).setToken(env.discordToken);

await rest.put(
  Routes.applicationGuildCommands(env.discordApplicationId, env.discordGuildId),
  { body: commandDefinitions },
);

console.log(`Deployed ${commandDefinitions.length} guild commands.`);
