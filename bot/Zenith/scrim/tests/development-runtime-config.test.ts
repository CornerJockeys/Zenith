import {afterEach,expect,it,vi} from 'vitest';
import {loadBotEnvironment} from '../src/config/env.js';

const fields={
 DISCORD_TOKEN:'test-token',
 DISCORD_APPLICATION_ID:'123456789012345678',
 DISCORD_GUILD_ID:'123456789012345679',
 DATABASE_URL:'postgres://localhost/test',
 TM_LEAGUE_API_BASE_URL:'https://zenith-api-test.zenithtrackmania.workers.dev',
 SCRIM_COORDINATOR_TOKEN:'a'.repeat(64),
 SCRIM_RECORDING_SEASON_ID:'sandbox-weekend',
 ZENITH_COMPETITION_ENVIRONMENT:'testing',
 SCRIM_DEVELOPMENT_FFA_ENABLED:undefined,
 SCRIM_DEVELOPMENT_MAPS_JSON:JSON.stringify([{key:'test-map',uid:'real-provided-uid',name:'Operator Map'}])
};
function env(values:Record<string,string|undefined>={}){
 for(const [k,v] of Object.entries({...fields,...values}))vi.stubEnv(k,v);
 return loadBotEnvironment();
}
afterEach(()=>vi.unstubAllEnvs());

it('enables only a 4-player no-credit development queue with operator-supplied ordered maps',()=>{
 const config=env().developmentQueue;
 expect(config).toEqual({queueKey:'development',queueSize:4,maps:[{order:1,key:'test-map',uid:'real-provided-uid',name:'Operator Map'}]});
});

it('enables FFA only with explicit isolated configuration and manual rooms',()=>{
 expect(env({SCRIM_DEVELOPMENT_FFA_ENABLED:'true',SCRIM_DEVELOPMENT_MAPS_JSON:undefined}).developmentQueue).toEqual({queueKey:'development',queueSize:4,maps:[],ffa:true});
 for(const bad of [{SCRIM_DEVELOPMENT_MAPS_JSON:fields.SCRIM_DEVELOPMENT_MAPS_JSON},{ZENITH_COMPETITION_ENVIRONMENT:'production'},{SCRIM_ROOM_ASSIGNMENT_SYNC_ENABLED:'true'},{SCRIM_DEVELOPMENT_FFA_ENABLED:'invalid'}]){
  expect(()=>env({SCRIM_DEVELOPMENT_FFA_ENABLED:'true',SCRIM_DEVELOPMENT_MAPS_JSON:undefined,...bad})).toThrow();vi.unstubAllEnvs();
 }
});

it('keeps development queues disabled without explicit map configuration',()=>{
 expect(env({SCRIM_DEVELOPMENT_MAPS_JSON:undefined}).developmentQueue).toBeUndefined();
});

it('denies non-testing, non-sandbox and unauthenticated coordinator configuration',()=>{
 for(const overrides of [
  {ZENITH_COMPETITION_ENVIRONMENT:'production'},
  {SCRIM_RECORDING_SEASON_ID:'season-one'},
  {SCRIM_COORDINATOR_TOKEN:undefined},
  {TM_LEAGUE_API_BASE_URL:'https://zenith-api.zenithtrackmania.workers.dev'},
  {TM_LEAGUE_API_BASE_URL:'https://zenith-api-test.zenithtrackmania.workers.dev/other'}
 ]){
  expect(()=>env(overrides)).toThrow();
  vi.unstubAllEnvs();
 }
});

it('rejects malformed maps and never silently invents a map pool',()=>{
 for(const raw of ['[]','not-json',JSON.stringify([{key:'map',uid:'',name:'Unknown'}]),JSON.stringify([{key:'map',uid:'x',name:'One'},{key:'map',uid:'x',name:'Two'}])]){
  expect(()=>env({SCRIM_DEVELOPMENT_MAPS_JSON:raw})).toThrow();
  vi.unstubAllEnvs();
 }
});

it('runs testing without any Discord gateway credentials, even if stale credentials were supplied',()=>{
 const config=env({DISCORD_TOKEN:undefined,DISCORD_APPLICATION_ID:undefined,DISCORD_GUILD_ID:undefined,DISCORD_GUILD_IDS:undefined});
 expect(config.gatewayEnabled).toBe(false);expect(config.discordToken).toBe('');expect(config.discordGuildIds).toEqual([]);
 expect(env().discordToken).toBe('');
 expect(env({ZENITH_COMPETITION_ENVIRONMENT:'production',SCRIM_DEVELOPMENT_MAPS_JSON:undefined}).gatewayEnabled).toBe(true);
});

it('permits managed network ingress only for authenticated headless development mode',()=>{
 const settings={SCRIM_STATUS_BRIDGE_ENABLED:'true',SCRIM_STATUS_BRIDGE_TOKEN:'b'.repeat(64),SCRIM_DEVELOPMENT_COMMAND_BRIDGE_TOKEN:'c'.repeat(64),SCRIM_HOSTED_BETA_INGRESS_ENABLED:'true'};
 expect(env(settings).statusBridge?.hostedBetaIngress).toBe(true);
 expect(env({...settings,SCRIM_HOSTED_BETA_INGRESS_ENABLED:undefined}).statusBridge?.hostedBetaIngress).toBe(false);
 for(const bad of [{SCRIM_DEVELOPMENT_COMMAND_BRIDGE_TOKEN:undefined},{SCRIM_STATUS_BRIDGE_ENABLED:'false'},{SCRIM_DEVELOPMENT_MAPS_JSON:undefined},{SCRIM_ROOM_ASSIGNMENT_SYNC_ENABLED:'true'},{ZENITH_COMPETITION_ENVIRONMENT:'production'},{SCRIM_HOSTED_BETA_INGRESS_ENABLED:'invalid'}]){
  expect(()=>env({...settings,...bad})).toThrow();vi.unstubAllEnvs();
 }
});
