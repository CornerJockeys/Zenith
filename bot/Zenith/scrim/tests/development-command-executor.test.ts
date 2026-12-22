import {describe,it,expect,vi} from 'vitest';
import {createDevelopmentCommandExecutor} from '../src/integrations/development-command-executor.js';
import {DEVELOPMENT_COMMAND_SCHEMA,type DevelopmentCommand} from '../src/integrations/development-command-protocol.js';
import type {ReceiptClaim} from '../src/persistence/development-command-receipts.js';
import type {QueueService} from '../src/core/queue-service.js';
const command:DevelopmentCommand={schema:DEVELOPMENT_COMMAND_SCHEMA,leagueId:'Zenith',queueKey:'development',discordUserId:'123456789012345678',requestId:'12345678-1234-4234-8234-123456789012',action:'leave'};
function setup(){
 let claim:ReceiptClaim={kind:'reserved'};
 const receipts={claim:vi.fn(async()=>claim),complete:vi.fn(async(_scope:unknown,result:Record<string,unknown>)=>{claim={kind:'replayed',result};})};
 const resolve=vi.fn(async(id:string)=>({discordId:id,playerId:'TM1',leagueName:'Test',division:null}));
 const leave=vi.fn(async()=>true);
 const join=vi.fn();
 const queue={leave,join,retryFormation:vi.fn(),checkInCurrent:vi.fn()} as unknown as Pick<QueueService,'join'|'leave'|'retryFormation'|'checkInCurrent'>;
 const execute=createDevelopmentCommandExecutor({leagueId:'Zenith',queueKey:'development',receipts,resolve,queue});
 return {execute,receipts,resolve,leave,join,setClaim:(next:ReceiptClaim)=>{claim=next;}};
}
describe('durable development command execution',()=>{
 it('replays a completed request without repeating the mutation',async()=>{
  const t=setup();const first=await t.execute(command);
  expect(first.status).toBe(200);expect(first.body.competitiveCreditConfirmed).toBe(false);
  expect(await t.execute(command)).toEqual(first);expect(t.leave).toHaveBeenCalledTimes(1);
  expect(t.receipts.complete).toHaveBeenCalledTimes(1);
 });
 it('stores count in the receipt and does not claim another group formed for this actor',async()=>{
  const t=setup();const cmd={...command,action:'join' as const};
  t.join.mockResolvedValue({queueProgress:null,formedScrim:{participants:[{playerId:'TM2',discordUserId:'123456789012345679'}]}});
  const r=await t.execute(cmd);expect(r.body).toMatchObject({joined:true,formed:false,queueProgress:null});
  expect(await t.execute(cmd)).toEqual(r);expect(t.join).toHaveBeenCalledTimes(1);
 });
 it('reports the joining field progress and actor-specific formation',async()=>{
  const t=setup();const cmd={...command,action:'join' as const};
  t.join.mockResolvedValueOnce({queueProgress:{players:3,capacity:4},formedScrim:null});
  expect((await t.execute(cmd)).body).toMatchObject({formed:false,queueProgress:{players:3,capacity:4}});
  t.setClaim({kind:'reserved'});
  t.join.mockResolvedValueOnce({queueProgress:{players:4,capacity:4},formedScrim:{participants:[{playerId:'TM1',discordUserId:command.discordUserId},{playerId:'TM2'},{playerId:'TM3'},{playerId:'TM4'}]}});
  expect((await t.execute({...cmd,requestId:'12345678-1234-4234-8234-123456789013'})).body).toMatchObject({formed:true,queueProgress:{players:4,capacity:4}});
 });
 it('blocks pending and conflicting requests without dispatch',async()=>{
  const t=setup();t.setClaim({kind:'pending'});
  expect((await t.execute(command)).status).toBe(503);
  t.setClaim({kind:'conflict'});expect((await t.execute(command)).status).toBe(409);
  expect(t.leave).not.toHaveBeenCalled();
 });
 it('does not dispatch if identity changes after reservation',async()=>{
  const t=setup();t.resolve.mockResolvedValueOnce({discordId:command.discordUserId,playerId:'TM1',leagueName:'Test',division:null});
  t.resolve.mockResolvedValueOnce({discordId:command.discordUserId,playerId:'TM2',leagueName:'Test',division:null});
  expect((await t.execute(command)).status).toBe(403);expect(t.leave).not.toHaveBeenCalled();
 });
 it('does not repeat a mutation after completion fails',async()=>{
  const t=setup();t.receipts.complete.mockRejectedValueOnce(Error('connection lost'));
  expect((await t.execute(command)).status).toBe(503);
  t.setClaim({kind:'pending'});expect((await t.execute(command)).status).toBe(503);
  expect(t.leave).toHaveBeenCalledTimes(1);
 });
 it('rejects a different queue before claiming a receipt',async()=>{
  const t=setup();expect((await t.execute({...command,queueKey:'production'})).status).toBe(400);
  expect(t.receipts.claim).not.toHaveBeenCalled();
 });
});
