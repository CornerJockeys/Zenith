import { Client, GatewayIntentBits } from 'discord.js';
import { QueueService } from './core/queue-service.js';
import { InteractionHandler } from './discord/interaction-handler.js';
import { TmLeagueApiPlayerResolver } from './integrations/tm-league-api-player-resolver.js';
import { createPool } from './persistence/pool.js';
import {
  PostgresEventOutbox,
  PostgresQueueRepository,
  PostgresScrimRepository,
} from './persistence/postgres-repositories.js';

export interface ScrimBotAppOptions {
  discordToken: string;
  databaseUrl: string;
  apiBaseUrl: string;
}

export function createScrimBotApp(options: ScrimBotAppOptions) {
  const pool = createPool(options.databaseUrl);
  const queueRepository = new PostgresQueueRepository(pool);
  const scrimRepository = new PostgresScrimRepository(pool);
  const outbox = new PostgresEventOutbox(pool);
  const queueService = new QueueService({ queueRepository, scrimRepository, outbox });
  const playerIdentityResolver = new TmLeagueApiPlayerResolver(options.apiBaseUrl);
  const interactionHandler = new InteractionHandler({ queueService, playerIdentityResolver });

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    await interactionHandler.handle(interaction);
  });

  client.once('ready', (readyClient) => {
    console.log(`MLE scrim bot connected as ${readyClient.user.tag}`);
  });

  return {
    async start() {
      await pool.query('SELECT 1');
      await client.login(options.discordToken);
    },
    async stop() {
      client.destroy();
      await pool.end();
    },
  };
}
