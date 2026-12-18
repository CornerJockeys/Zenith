import { createScrimBotApp } from './app.js';
import { loadBotEnvironment } from './config/env.js';

const env = loadBotEnvironment();
const app = createScrimBotApp({
  gatewayEnabled: env.gatewayEnabled,
  discordToken: env.discordToken,
  discordGuildIds: env.discordGuildIds,
  databaseUrl: env.databaseUrl,
  apiBaseUrl: env.apiBaseUrl,
  checkinTimeoutMinutes: env.checkinTimeoutMinutes,
  recordingCoordinator: env.recordingCoordinator,
  developmentQueue: env.developmentQueue,
  roomAssignmentSyncEnabled: env.roomAssignmentSyncEnabled,
  statusBridge:env.statusBridge,
});

const shutdown = async () => {
  await app.stop();
  process.exit(0);
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await app.start();
