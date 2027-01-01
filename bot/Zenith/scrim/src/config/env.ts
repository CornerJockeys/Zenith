import path from 'node:path';
import {parseDevelopmentQueueConfig,type DevelopmentQueueConfig} from './development-queue.js';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

try {
  loadEnvFile(path.join(root, '.env'));
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== 'ENOENT') throw error;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function discordGuildIds(): string[] {
  const raw = process.env.DISCORD_GUILD_IDS?.trim() || process.env.DISCORD_GUILD_ID?.trim();
  if (!raw) {
    throw new Error('DISCORD_GUILD_IDS or DISCORD_GUILD_ID is required');
  }

  const guildIds = [...new Set(
    raw
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  )];

  if (guildIds.length === 0) {
    throw new Error('At least one Discord guild ID is required');
  }

  return guildIds;
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

export interface BotEnvironment {
  gatewayEnabled: boolean;
  discordToken: string;
  discordApplicationId: string;
  discordGuildIds: string[];
  databaseUrl: string;
  apiBaseUrl: string;
  checkinTimeoutMinutes: number;
  recordingCoordinator?: {token:string;seasonId:string};
  developmentQueue?: DevelopmentQueueConfig;
  roomAssignmentSyncEnabled: boolean;
  statusBridge?: {token:string;port:number;hostedBetaIngress?:boolean;hostedPilotIngress?:boolean;development?:{token:string;queueKey:string;mutationsEnabled?:boolean}};
}

export function loadBotEnvironment(): BotEnvironment {
  const token=process.env.SCRIM_COORDINATOR_TOKEN?.trim();
  const seasonId=process.env.SCRIM_RECORDING_SEASON_ID?.trim();
  if(Boolean(token)!==Boolean(seasonId))throw new Error('SCRIM_COORDINATOR_TOKEN and SCRIM_RECORDING_SEASON_ID must be configured together');
  const pilot=process.env.SCRIM_PRODUCTION_PILOT_ENABLED?.trim()||'false';
  if(!['true','false'].includes(pilot))throw Error('Invalid production pilot switch');
  const pilotEnabled=pilot==='true';
  const developmentMaps=process.env.SCRIM_DEVELOPMENT_MAPS_JSON?.trim();
  const ffa=process.env.SCRIM_DEVELOPMENT_FFA_ENABLED?.trim()||'false';
  if(!['true','false'].includes(ffa)||ffa==='true'&&developmentMaps)throw Error('FFA uses dashboard configuration; remove legacy development map JSON');
  let developmentQueue:DevelopmentQueueConfig|undefined;
  if(pilotEnabled){
    if(process.env.ZENITH_COMPETITION_ENVIRONMENT!=='production'||!token||!seasonId||seasonId==='sandbox-weekend'||developmentMaps||ffa==='true')
      throw Error('Production pilot requires an explicit production season and coordinator');
    const endpoint=new URL(required('TM_LEAGUE_API_BASE_URL'));
    if(endpoint.origin!=='https://zenith-api.zenithtrackmania.workers.dev'||endpoint.pathname!=='/'||endpoint.search||endpoint.hash||endpoint.username||endpoint.password)
      throw Error('Production pilot must use the canonical production Worker');
    const maps=required('SCRIM_PILOT_MAPS_JSON');
    if(maps.length>12000)throw Error('Pilot map configuration too large');
    let parsed:unknown;try{parsed=JSON.parse(maps);}catch{throw Error('Invalid pilot map JSON');}
    developmentQueue=Object.freeze({...parseDevelopmentQueueConfig(parsed),queueKey:'pilot'});
  }
  if(developmentMaps||ffa==='true'){
    if(process.env.ZENITH_COMPETITION_ENVIRONMENT!=='testing'||seasonId!=='sandbox-weekend'||!token)throw Error('Development scrim queue requires isolated testing and sandbox-weekend coordinator');
    const endpoint=new URL(required('TM_LEAGUE_API_BASE_URL'));
    if(endpoint.protocol!=='https:'||endpoint.hostname!=='zenith-api-test.zenithtrackmania.workers.dev'||endpoint.port||endpoint.username||endpoint.password||endpoint.pathname!=='/'||endpoint.search||endpoint.hash)throw Error('Development scrim queue must use the isolated Zenith testing Worker');
    if(ffa==='true')developmentQueue=Object.freeze({queueKey:'development',queueSize:4,maps:Object.freeze([]),ffa:true});
    else if(developmentMaps){
    if(developmentMaps.length>12000)throw Error('Development scrim map configuration too large');
    let parsed:unknown;
    try{parsed=JSON.parse(developmentMaps);}catch{throw Error('Invalid development scrim map JSON');}
    developmentQueue=parseDevelopmentQueueConfig(parsed);
    }
  }
  const sync=process.env.SCRIM_ROOM_ASSIGNMENT_SYNC_ENABLED?.trim()||'false';
  if(!['true','false'].includes(sync))throw Error('SCRIM_ROOM_ASSIGNMENT_SYNC_ENABLED must be true or false');
  if(ffa==='true'&&sync==='true')throw Error('FFA requires manual rooms');
  if(sync==='true'&&(!token||!seasonId))throw Error('Room assignment synchronization requires recording coordinator configuration');
  const bridge=process.env.SCRIM_STATUS_BRIDGE_ENABLED?.trim()||'false';
  const bridgeToken=process.env.SCRIM_STATUS_BRIDGE_TOKEN?.trim()||'';
  if(!['true','false'].includes(bridge))throw Error('Invalid status bridge switch');
  const port=positiveInteger('SCRIM_STATUS_BRIDGE_PORT',8788);
  if(bridge==='true'&&(!token||!seasonId||!/^[a-f0-9]{64}$/.test(bridgeToken)||bridgeToken===token||bridgeToken===process.env.DISCORD_TOKEN?.trim()||port>65535))throw Error('Invalid status bridge configuration');
  const developmentBridgeToken=pilotEnabled?process.env.SCRIM_PILOT_COMMAND_TOKEN?.trim():process.env.SCRIM_DEVELOPMENT_COMMAND_BRIDGE_TOKEN?.trim();
  if(pilotEnabled&&(bridge!=='true'||!developmentBridgeToken||process.env.SCRIM_DEVELOPMENT_COMMAND_BRIDGE_TOKEN||process.env.SCRIM_DEVELOPMENT_COMMAND_MUTATIONS_ENABLED))
    throw Error('Production pilot requires a dedicated command bridge');
  if(developmentBridgeToken&&(!developmentQueue||bridge!=='true'||!/^[a-f0-9]{64}$/.test(developmentBridgeToken)||developmentBridgeToken===bridgeToken||developmentBridgeToken===token||developmentBridgeToken===process.env.DISCORD_TOKEN?.trim()))throw Error('Invalid isolated development command bridge configuration');
  const mutations=pilotEnabled?'true':process.env.SCRIM_DEVELOPMENT_COMMAND_MUTATIONS_ENABLED?.trim()||'false';
  if(!['true','false'].includes(mutations))throw Error('Invalid development command mutation switch');
  if(mutations==='true'&&(!developmentBridgeToken||!developmentQueue||bridge!=='true'))throw Error('Development mutations require isolated command bridge configuration');
  const gatewayEnabled=process.env.ZENITH_COMPETITION_ENVIRONMENT!=='testing'&&!pilotEnabled;
  if(!gatewayEnabled&&bridge==='true'&&!developmentBridgeToken)throw Error('Isolated listener requires its development endpoint');
  const hostedIngress=process.env.SCRIM_HOSTED_BETA_INGRESS_ENABLED?.trim()||'false';
  if(!['true','false'].includes(hostedIngress))throw Error('Invalid hosted beta ingress switch');
  if(hostedIngress==='true'&&(gatewayEnabled||!developmentQueue||bridge!=='true'||!developmentBridgeToken||sync==='true'))throw Error('Hosted ingress requires the isolated headless beta command listener and no room sync');
  if(pilotEnabled&&(hostedIngress==='true'||sync==='true'||!/^[-a-zA-Z0-9_]{1,63}$/.test(required('SCRIM_PILOT_DATABASE_NAME'))))
    throw Error('Invalid production pilot hosting configuration');
  return {
    gatewayEnabled,
    statusBridge:bridge==='true'?{token:bridgeToken,port,hostedBetaIngress:hostedIngress==='true',hostedPilotIngress:pilotEnabled,...(developmentBridgeToken?{development:{token:developmentBridgeToken,queueKey:developmentQueue!.queueKey,mutationsEnabled:mutations==='true'}}:{})}:undefined,
    roomAssignmentSyncEnabled:sync==='true',
    recordingCoordinator:token&&seasonId?{token,seasonId}:undefined,
    developmentQueue,
    discordToken: gatewayEnabled?required('DISCORD_TOKEN'):'',
    discordApplicationId: gatewayEnabled?required('DISCORD_APPLICATION_ID'):'',
    discordGuildIds: gatewayEnabled?discordGuildIds():[],
    databaseUrl: required('DATABASE_URL'),
    apiBaseUrl: required('TM_LEAGUE_API_BASE_URL'),
    checkinTimeoutMinutes: positiveInteger('CHECKIN_TIMEOUT_MINUTES', 10),
  };
}
