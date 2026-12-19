import { afterEach, describe, expect, it, vi } from 'vitest';
import { TmLeagueApiPlayerResolver } from '../src/integrations/tm-league-api-player-resolver.js';
import { ScrimCoordinatorClient } from '../src/integrations/scrim-coordinator-client.js';
afterEach(()=>vi.unstubAllGlobals());
const token='x'.repeat(32),base='https://example.test';
describe('canonical scrim coordinator',()=>{
 it('uses stable TMID and authenticates without a public identity lookup',async()=>{
  const request=vi.fn(async (_url:URL,_init:RequestInit)=>new Response(JSON.stringify({tmid:'TM123',accountId:'account-123',tmName:'Player One',discordId:'123456789',membershipStatus:'active',division:null})));
  vi.stubGlobal('fetch',request);
  await expect(new TmLeagueApiPlayerResolver(base,token).resolveByDiscordId('123456789')).resolves.toEqual({playerId:'TM123',leagueName:'Player One',discordId:'123456789',division:null});
  expect(request.mock.calls[0]?.[0].pathname).toBe('/v1/internal/scrim-intake/identity/resolve');
  expect(request.mock.calls[0]?.[1].headers).toMatchObject({Authorization:'Bearer '+token});
 });
 it('returns null only for missing identity and fails closed without credentials',async()=>{
  const request=vi.fn(async()=>new Response(null,{status:404}));vi.stubGlobal('fetch',request);
  await expect(new TmLeagueApiPlayerResolver(base,token).resolveByDiscordId('123456789')).resolves.toBeNull();
  await expect(new TmLeagueApiPlayerResolver(base).resolveByDiscordId('123456789')).rejects.toThrow('not configured');
  expect(request).toHaveBeenCalledTimes(1);
 });
 it('rejects a missing, denied or mismatched admission decision',async()=>{
  const check=new ScrimCoordinatorClient(base,token).admissionCheck('test','s1'),players=[{playerId:'TM123',discordUserId:'123456789'}];
  const reply=(allowed:boolean,tmidNumber=123)=>new Response(JSON.stringify({seasonId:'s1',queueKey:'test',checkedAt:Math.floor(Date.now()/1000),allowed,participants:[{tmidNumber,allowed,code:allowed?null:'scrim_restricted'}]}));
  vi.stubGlobal('fetch',vi.fn(async()=>reply(true)));
  await expect(check('test','test',players)).resolves.toBeUndefined();
  vi.stubGlobal('fetch',vi.fn(async()=>reply(false)));
  await expect(check('test','test',players)).rejects.toThrow('not currently cleared');
  vi.stubGlobal('fetch',vi.fn(async()=>reply(true,456)));
  await expect(check('test','test',players)).rejects.toThrow('could not be confirmed');
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(null,{status:503})));
  await expect(check('test','test',players)).rejects.toThrow('could not be confirmed');
 });
});
