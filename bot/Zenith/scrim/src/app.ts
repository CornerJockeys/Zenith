import { Client, GatewayIntentBits } from 'discord.js';
import { QueueService } from './core/queue-service.js';
import { InteractionHandler } from './discord/interaction-handler.js';
import { handleSealReply } from './discord/seal-reply.js';
import { TM_LEAGUE_CONFIG } from './generated/league-config.generated.js';
import { TmLeagueApiPlayerProfileProvider } from './integrations/tm-league-api-player-profile.js';
import { TmLeagueApiPlayerResolver } from './integrations/tm-league-api-player-resolver.js';
import { PostgresMapHistoryRepository } from './persistence/postgres-map-history-repository.js';
import { PostgresMatchPlanRepository } from './persistence/postgres-match-plan-repository.js';
import { PostgresRoomPlanRepository } from './persistence/postgres-room-plan-repository.js';
import { createPool } from './persistence/pool.js';
import {
  PostgresEligibilityRepository,
  PostgresEventOutbox,
  PostgresQueueRepository,
  PostgresScrimRepository,
} from './persistence/postgres-repositories.js';

export interface ScrimBotAppOptions {
  discordToken: string;
  databaseUrl: string;
  apiBaseUrl: string;
  checkinTimeoutMinutes: number;
}

export function createScrimBotApp(options: ScrimBotAppOptions) {
  const pool = createPool(options.databaseUrl);
  const queueRepository = new PostgresQueueRepository(pool);
  const scrimRepository = new PostgresScrimRepository(pool);
  const eligibilityRepository = new PostgresEligibilityRepository(pool);
  const matchPlanRepository = new PostgresMatchPlanRepository(pool);
  const mapHistoryRepository = new PostgresMapHistoryRepository(pool);
  const roomPlanRepository = new PostgresRoomPlanRepository(pool);
  const outbox = new PostgresEventOutbox(pool);
  const queueService = new QueueService({
    queueRepository,
    scrimRepository,
    matchPlanRepository,
    mapHistoryRepository,
    roomPlanRepository,
    outbox,
  });
  const playerIdentityResolver = new TmLeagueApiPlayerResolver(options.apiBaseUrl);
  const playerProfileProvider = new TmLeagueApiPlayerProfileProvider(options.apiBaseUrl);
  const interactionHandler = new InteractionHandler({
    queueService,
    playerIdentityResolver,
    playerProfileProvider,
    eligibilityRepository,
  });

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });
  let checkinSweep: NodeJS.Timeout | null = null;

  client.on('interactionCreate', async (interaction) => {
    if (interaction.isAutocomplete()) {
      await interactionHandler.handleAutocomplete(interaction);
      return;
    }
    if (interaction.isChatInputCommand()) {
      await interactionHandler.handle(interaction);
    }
  });

  client.on('messageCreate', async (message) => {
    try {
      await handleSealReply(message);
    } catch (error) {
      console.error('Failed to send seal reply:', error);
    }
  });

  client.once('clientReady', (readyClient) => {
    console.log(`${TM_LEAGUE_CONFIG.league.name} scrim bot connected as ${readyClient.user.tag}`);
  });

  const sweepExpiredCheckins = async () => {
    try {
      const cancelled = await queueService.cancelExpiredCheckins(
        TM_LEAGUE_CONFIG.league.id,
        options.checkinTimeoutMinutes * 60 * 1000,
      );
      if (cancelled.length > 0) {
        console.log(`Cancelled ${cancelled.length} expired scrim check-in session(s).`);
      }
    } catch (error) {
      console.error('Failed to sweep expired scrim check-ins:', error);
    }
  };

  return {
    async start() {
      await pool.query('SELECT 1');
      await sweepExpiredCheckins();
      checkinSweep = setInterval(() => void sweepExpiredCheckins(), 60_000);
      checkinSweep.unref();
      await client.login(options.discordToken);
    },
    async stop() {
      if (checkinSweep) clearInterval(checkinSweep);
      checkinSweep = null;
      client.destroy();
      await pool.end();
    },
  };
}
