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
  ...(process.env.ZENITH_SERVICE_CHANNEL_ROUTING_ENABLED==='true'?{channelRouting:{token:requiredEnv('ZENITH_OPS_CHANNEL_CONFIG_TOKEN'),applicationId:requiredEnv('ZENITH_OPS_DISCORD_APPLICATION_ID'),proofToken:process.env.ZENITH_OPS_CHANNEL_PROOF_TOKEN?.trim(),actionToken:process.env.ZENITH_OPS_CHANNEL_ACTION_TOKEN?.trim()}}:{}),
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}; shutting down Zenith OPS bot.`);
  await app.stop();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.start();
