import {afterEach,describe,expect,it,vi} from 'vitest';
import {loadBotEnvironment} from '../src/config/env.js';
import {validateDevelopmentCommand,DEVELOPMENT_COMMAND_SCHEMA} from '../src/integrations/development-command-protocol.js';

describe('production scrim pilot',()=>{
 afterEach(()=>vi.unstubAllEnvs());
 function configure(){
  const values:Record<string,string>={
   ZENITH_COMPETITION_ENVIRONMENT:'production',SCRIM_PRODUCTION_PILOT_ENABLED:'true',
   SCRIM_COORDINATOR_TOKEN:'c'.repeat(64),SCRIM_RECORDING_SEASON_ID:'season-one',
   TM_LEAGUE_API_BASE_URL:'https://zenith-api.zenithtrackmania.workers.dev',
   SCRIM_PILOT_MAPS_JSON:'',
   SCRIM_PILOT_DATABASE_NAME:'zenith_pilot_prod',DATABASE_URL:'postgres://user:pass@localhost/zenith_pilot_prod',
   SCRIM_STATUS_BRIDGE_ENABLED:'true',SCRIM_STATUS_BRIDGE_TOKEN:'b'.repeat(64),
   SCRIM_PILOT_COMMAND_TOKEN:'a'.repeat(64),SCRIM_DEVELOPMENT_MAPS_JSON:'',
   SCRIM_DEVELOPMENT_FFA_ENABLED:'false',SCRIM_DEVELOPMENT_COMMAND_BRIDGE_TOKEN:'',
   SCRIM_DEVELOPMENT_COMMAND_MUTATIONS_ENABLED:'',SCRIM_HOSTED_BETA_INGRESS_ENABLED:'false',
   SCRIM_ROOM_ASSIGNMENT_SYNC_ENABLED:'false',
  };
  for(const [k,v] of Object.entries(values))vi.stubEnv(k,v);
 }
 it('uses a headless, dedicated pilot four-player room rotation queue',()=>{
  configure();const e=loadBotEnvironment();
  expect(e.gatewayEnabled).toBe(false);expect(e.developmentQueue?.queueKey).toBe('pilot');
  expect(e.developmentQueue?.ffa).toBe(true);expect(e.developmentQueue?.maps).toEqual([]);
  expect(e.statusBridge?.hostedPilotIngress).toBe(true);
  expect(e.statusBridge?.development?.mutationsEnabled).toBe(true);
 });
 it('rejects sandbox, wrong endpoint, approved maps and shared credentials',()=>{
  for(const [k,v] of [
   ['SCRIM_RECORDING_SEASON_ID','sandbox-weekend'],['TM_LEAGUE_API_BASE_URL','https://zenith-api-test.zenithtrackmania.workers.dev'],
   ['SCRIM_PILOT_MAPS_JSON','[{}]'],['SCRIM_PILOT_COMMAND_TOKEN','b'.repeat(64)],
   ['ZENITH_COMPETITION_ENVIRONMENT','testing'],['SCRIM_DEVELOPMENT_FFA_ENABLED','true'],
  ]){
   configure();vi.stubEnv(k!,v!);expect(()=>loadBotEnvironment()).toThrow();
  }
 });
 it('rejects cross-environment command scopes',()=>{
  const command={schema:DEVELOPMENT_COMMAND_SCHEMA,leagueId:'Zenith',discordUserId:'123456789012345678',
   requestId:'00000000-0000-4000-8000-000000000001',action:'join',queueKey:'pilot'};
  expect(validateDevelopmentCommand(command,{leagueId:'Zenith',queueKey:'pilot',environment:'production-pilot'}).ok).toBe(true);
  expect(validateDevelopmentCommand(command,{leagueId:'Zenith',queueKey:'pilot',environment:'testing'}).ok).toBe(false);
 });
});
