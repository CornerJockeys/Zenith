import { createOpsBotApp } from './app.js';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const app = createOpsBotApp({
  discordToken: requiredEnv('DISCORD_TOKEN'),
  apiBaseUrl: requiredEnv('ZENITH_API_BASE_URL'),
  issuerToken: requiredEnv('TM_OPS_SESSION_ISSUER_TOKEN'),
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}; shutting down Zenith OPS bot.`);
  await app.stop();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.start();
