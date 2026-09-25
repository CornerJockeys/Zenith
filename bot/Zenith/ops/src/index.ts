import { createOpsBotApp } from './app.js';
import {
  loadPlayerRegistrationDiscordConfig,
  loadTicketingDiscordConfig,
  loadZenithApiBaseUrl,
} from './config/platform.js';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const app = createOpsBotApp({
  discordToken: requiredEnv('DISCORD_TOKEN'),
  apiBaseUrl: await loadZenithApiBaseUrl(),
  serviceToken: requiredEnv('ZENITH_BOT_SERVICE_TOKEN'),
  playerRegistration: await loadPlayerRegistrationDiscordConfig(),
  ticketing: await loadTicketingDiscordConfig(),
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}; shutting down Zenith OPS bot.`);
  await app.stop();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.start();
