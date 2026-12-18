import {describe,it,expect,vi} from 'vitest';
import {
 DEVELOPMENT_COMMAND_SCHEMA,validateDevelopmentCommand,resolveDevelopmentActor,
 requiresDurableDeduplication,type DevelopmentCommand
} from '../src/integrations/development-command-protocol.js';
const leagueId='Zenith',queueKey='development',discordUserId='123456789012345678';
const requestId='12345678-1234-4234-8234-123456789012';
const scope={leagueId,queueKey,environment:'testing' as const};
const base:DevelopmentCommand={schema:DEVELOPMENT_COMMAND_SCHEMA,leagueId,discordUserId,requestId,action:'status',queueKey:null};
describe('isolated one-app scrim command bridge contract',()=>{
 it('accepts only a strict bounded testing envelope',()=>{
  expect(validateDevelopmentCommand(base,scope)).toEqual({ok:true,command:base});
  expect(validateDevelopmentCommand({...base,action:'join',queueKey},scope).ok).toBe(true);
  expect(validateDevelopmentCommand({...base,action:'checkin',queueKey},scope).ok).toBe(false);
  for(const patch of [{action:'activate'},{leagueId:'different'},{discordUserId:'1'},{requestId:'random'},
   {schema:'zenith.production-command.v1'},{queueKey:'ML'},{extra:'secret'}]){
   expect(validateDevelopmentCommand({...base,...patch},scope).ok).toBe(false);
  }
  expect(validateDevelopmentCommand(base,{...scope,environment:'production'} as never)).toEqual({ok:false,error:'unavailable'});
 });
 it('re-binds actor independently from signed Worker claims and never trusts a caller TMID',async()=>{
  const resolve=vi.fn(async(id:string)=>({discordId:id,playerId:'TM1',leagueName:'Test',division:null}));
  expect((await resolveDevelopmentActor(base,resolve))?.playerId).toBe('TM1');
  expect(resolve).toHaveBeenCalledWith(discordUserId);
  expect(await resolveDevelopmentActor(base,async()=>({discordId:'999999999999999999',playerId:'TM1',leagueName:'Test',division:null}))).toBe(null);
  expect(await resolveDevelopmentActor(base,async()=>({discordId:discordUserId,playerId:'not-a-TMID',leagueName:'Test',division:null}))).toBe(null);
 });
 it('forbids unguarded write commands until durable delivery deduplication exists',()=>{
  expect(requiresDurableDeduplication('status')).toBe(false);
  for(const action of ['join','leave','retry','checkin'] as const)expect(requiresDurableDeduplication(action)).toBe(true);
 });
});
