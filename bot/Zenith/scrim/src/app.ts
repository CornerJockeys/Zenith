import {createDevelopmentCommandExecutor} from './integrations/development-command-executor.js';
import {PostgresDevelopmentCommandReceipts} from './persistence/development-command-receipts.js';
import {createStatusBridge} from './integrations/status-bridge.js';
import {TM_SCRIM_RULES} from './generated/scrim-rules.generated.js';
import type {DevelopmentQueueConfig} from './config/development-queue.js';
import { PostgresScrimActivation } from './integrations/postgres-scrim-activation.js';
import { RecordingIntakeSync } from "./integrations/recording-intake-sync.js";
import { RoomAssignmentSync } from "./integrations/room-assignment-sync.js";
import { Client, GatewayIntentBits } from 'discord.js';
import { QueueService } from './core/queue-service.js';
import { InteractionHandler } from './discord/interaction-handler.js';
import { handleSealReply } from './discord/seal-reply.js';
import { TM_LEAGUE_CONFIG } from './generated/league-config.generated.js';
import { TmLeagueApiPlayerProfileProvider } from './integrations/tm-league-api-player-profile.js';
import { ScrimCoordinatorClient } from './integrations/scrim-coordinator-client.js';
import { TmLeagueApiPlayerResolver } from './integrations/tm-league-api-player-resolver.js';
import { PostgresMapHistoryRepository } from './persistence/postgres-map-history-repository.js';
import { PostgresMatchPlanRepository } from './persistence/postgres-match-plan-repository.js';
import { PostgresRoomPlanRepository } from './persistence/postgres-room-plan-repository.js';
import { readPlayerSessionStatus } from './persistence/player-session-status.js';
import { createPool } from './persistence/pool.js';
import {
  PostgresEligibilityRepository,
  PostgresEventOutbox,
  PostgresQueueRepository,
  PostgresScrimRepository,
} from './persistence/postgres-repositories.js';

export interface ScrimBotAppOptions {
  gatewayEnabled?: boolean;
  discordToken: string;
  discordGuildIds: readonly string[];
  databaseUrl: string;
  apiBaseUrl: string;
  checkinTimeoutMinutes: number;
  recordingCoordinator?: {token:string;seasonId:string};
  developmentQueue?: DevelopmentQueueConfig;
  roomAssignmentSyncEnabled?: boolean;
  statusBridge?: {token:string;port:number;hostedBetaIngress?:boolean;hostedPilotIngress?:boolean;development?:{token:string;queueKey:string;mutationsEnabled?:boolean}};
}

export function createScrimBotApp(options: ScrimBotAppOptions) {
  const gatewayEnabled=options.gatewayEnabled??!options.developmentQueue;
  if(options.developmentQueue&&gatewayEnabled)throw Error('Isolated development queue must use the canonical Worker, not a Discord Gateway');
  if(options.developmentQueue?.ffa){
    const pilot=options.developmentQueue.queueKey==='pilot';
    if(!options.recordingCoordinator?.token||options.roomAssignmentSyncEnabled||
      (pilot?options.recordingCoordinator.seasonId==='sandbox-weekend'||options.apiBaseUrl.replace(/\/$/,'')!=='https://zenith-api.zenithtrackmania.workers.dev':
       options.recordingCoordinator.seasonId!=='sandbox-weekend'||options.apiBaseUrl.replace(/\/$/,'')!=='https://zenith-api-test.zenithtrackmania.workers.dev'))
      throw Error('FFA requires its configured coordinator and manual rooms');
  }
  if(options.roomAssignmentSyncEnabled&&!options.recordingCoordinator)throw Error('Room assignment synchronization requires recording coordinator configuration');
  const pool = createPool(options.databaseUrl);
  const queueRepository = new PostgresQueueRepository(pool);
  const scrimRepository = new PostgresScrimRepository(pool);
  const eligibilityRepository = new PostgresEligibilityRepository(pool);
  const matchPlanRepository = new PostgresMatchPlanRepository(pool,true,true);
  const mapHistoryRepository = new PostgresMapHistoryRepository(pool);
  const roomPlanRepository = new PostgresRoomPlanRepository(pool);
  const outbox = new PostgresEventOutbox(pool);
  const coordinator=new ScrimCoordinatorClient(options.apiBaseUrl,options.recordingCoordinator?.token);
  const activation=new PostgresScrimActivation(pool,coordinator,TM_LEAGUE_CONFIG.league.id,options.recordingCoordinator?.seasonId??'',options.developmentQueue?.ffa===true,options.developmentQueue?.ffa&&options.developmentQueue.queueKey!=='pilot'?()=>coordinator.ffaConfig(TM_LEAGUE_CONFIG.league.id):undefined,options.developmentQueue?.queueKey==='pilot');
  const queueService = new QueueService({
    developmentQueue:options.developmentQueue,
    operationalState:leagueId=>coordinator.operationalState(leagueId),
    prepareActivation:activation.prepare.bind(activation),
    admissionCheck:coordinator.admissionCheck(TM_LEAGUE_CONFIG.league.id,options.recordingCoordinator?.seasonId??''),
    queueRepository,
    scrimRepository,
    matchPlanRepository,
    mapHistoryRepository,
    roomPlanRepository,
    outbox,
  });
  const playerIdentityResolver = new TmLeagueApiPlayerResolver(options.apiBaseUrl,options.recordingCoordinator?.token);
  const development=options.statusBridge?.development;
  if(development?.mutationsEnabled&&(!options.developmentQueue||development.queueKey!==options.developmentQueue.queueKey))throw Error('Development mutations require the isolated configured queue');
  const execute=development?.mutationsEnabled?createDevelopmentCommandExecutor({
    leagueId:TM_LEAGUE_CONFIG.league.id,queueKey:development.queueKey,
    receipts:new PostgresDevelopmentCommandReceipts(pool),queue:queueService,
    resolve:playerIdentityResolver.resolveByDiscordId.bind(playerIdentityResolver),
  }):undefined;
  const statusBridge=options.statusBridge?createStatusBridge({...options.statusBridge,developmentOnly:!gatewayEnabled,development:development?{...development,execute}:undefined,leagueId:TM_LEAGUE_CONFIG.league.id,queuesEnabled:TM_SCRIM_RULES.enabled||Boolean(options.developmentQueue),operationalState:()=>coordinator.operationalState(TM_LEAGUE_CONFIG.league.id),resolve:playerIdentityResolver.resolveByDiscordId.bind(playerIdentityResolver),read:(leagueId,playerId,discordId)=>readPlayerSessionStatus(pool,leagueId,playerId,discordId)}):null;
  const playerProfileProvider = new TmLeagueApiPlayerProfileProvider(options.apiBaseUrl);
  const interactionHandler = new InteractionHandler({
    queueService,
    developmentQueue:options.developmentQueue,
    recordingGuildIds:options.discordGuildIds,
    submitRecording:coordinator.submitRecording.bind(coordinator),
    ownedReceipt:coordinator.ownedReceipt.bind(coordinator),
    playerHistory:coordinator.playerHistory.bind(coordinator),
    playerCard:coordinator.playerCard.bind(coordinator),
    playerEconomy:(playerId,discordId,division)=>coordinator.playerEconomy(options.recordingCoordinator?.seasonId??'',division,playerId,discordId),
    readScrimContext: (id,playerId,discordId)=>coordinator.participantContext(id,playerId,discordId),
    readPlayerSessionStatus: (leagueId, playerId, discordId) => readPlayerSessionStatus(pool, leagueId, playerId, discordId),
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
  const recordingSync = options.recordingCoordinator ? new RecordingIntakeSync(pool,{...options.recordingCoordinator,apiBaseUrl:options.apiBaseUrl,leagueId:TM_LEAGUE_CONFIG.league.id}) : null;
  const roomSync=options.roomAssignmentSyncEnabled&&options.recordingCoordinator?new RoomAssignmentSync(pool,{token:options.recordingCoordinator.token,apiBaseUrl:options.apiBaseUrl,leagueId:TM_LEAGUE_CONFIG.league.id}):null;
  let recordingSweep: NodeJS.Timeout | null = null;
  let recordingTask: Promise<void> | null = null;
  const sweepRecordings = () => {
    if (!recordingSync || recordingTask) return;
    recordingTask = (async()=>{await activation.sweepCancelled();if(roomSync)await roomSync.sweep();await recordingSync.sweep();})().catch(()=>console.error('Scrim recording reconciliation failed')).finally(()=>{recordingTask=null;});
  };

  client.on('interactionCreate', async (interaction) => {
    if (interaction.isAutocomplete()) {
      await interactionHandler.handleAutocomplete(interaction);
      return;
    }
    if (interaction.isButton()) {
      await interactionHandler.handleButton(interaction);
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
      if (recordingSync) { sweepRecordings(); recordingSweep=setInterval(sweepRecordings,60_000); recordingSweep.unref(); }
      if(gatewayEnabled)await client.login(options.discordToken);
      if(statusBridge)await statusBridge.start();
    },
    async stop() {
      if (checkinSweep) clearInterval(checkinSweep);
      checkinSweep = null;
      if(recordingSweep)clearInterval(recordingSweep);
      recordingSweep=null;
      if(statusBridge)await statusBridge.stop();
      await recordingTask;
      if(gatewayEnabled)client.destroy();
      await pool.end();
    },
  };
}
