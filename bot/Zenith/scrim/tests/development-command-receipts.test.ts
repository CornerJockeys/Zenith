import {describe,it,expect,vi} from 'vitest';
import {PostgresDevelopmentCommandReceipts,validReceiptScope} from '../src/persistence/development-command-receipts.js';
const scope={leagueId:'Zenith',requestId:'12345678-1234-4234-8234-123456789012',discordUserId:'123456789012345678',
 playerId:'TM1',action:'join' as const,queueKey:'development'};
type Row={discord_user_id:string;player_id:string;action:string;queue_key:string|null;state:'claimed'|'completed';response_json:Record<string,unknown>|null};
describe('durable development-command request ledger',()=>{
 it('checks immutable actor and command scope before any SQL',()=>{
  expect(validReceiptScope(scope)).toBe(true);
  for(const invalid of [{...scope,leagueId:'../other'},{...scope,discordUserId:'1'},
   {...scope,playerId:'admin'},{...scope,queueKey:'other/'},
   {...scope,action:'checkin' as const},{...scope,requestId:'not-a-uuid'}])
   expect(validReceiptScope(invalid)).toBe(false);
 });
 it('reserves once, blocks ambiguous retries, replays only completed matching results and denies scope reuse',async()=>{
  let row:Row|null=null,insertions=0;
  const query=vi.fn(async(sql:string,args?:unknown[])=>{
   if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rowCount:0,rows:[]};
   if(sql.includes('INSERT INTO development_command_receipts')){
    if(row)return {rowCount:0,rows:[]};
    insertions++;
    row={discord_user_id:String(args?.[2]),player_id:String(args?.[3]),action:String(args?.[4]),queue_key:String(args?.[5]),state:'claimed',response_json:null};
    return {rowCount:1,rows:[{request_id:scope.requestId}]};
   }
   if(sql.includes('SELECT discord_user_id'))return {rowCount:row?1:0,rows:row?[row]:[]};
   if(sql.includes('UPDATE development_command_receipts')){
    if(!row||row.state!=='claimed')return {rowCount:0,rows:[]};
    row.state='completed';row.response_json=JSON.parse(String(args?.[6]));
    return {rowCount:1,rows:[{request_id:scope.requestId}]};
   }
   throw Error('Unexpected SQL '+sql);
  });
  const client={query,release:vi.fn()},pool={connect:async()=>client,query};
  const ledger=new PostgresDevelopmentCommandReceipts(pool as never);
  expect(await ledger.claim(scope)).toEqual({kind:'reserved'});
  expect(await ledger.claim(scope)).toEqual({kind:'pending'});
  expect(await ledger.claim({...scope,discordUserId:'999999999999999999'})).toEqual({kind:'conflict'});
  expect(insertions).toBe(1);
  await ledger.complete(scope,{status:'accepted',scrimId:null});
  expect(await ledger.claim(scope)).toEqual({kind:'replayed',result:{status:'accepted',scrimId:null}});
  await expect(ledger.complete(scope,{status:'new'})).rejects.toThrow('development_command_receipt_not_completable');
  expect(insertions).toBe(1);
 });
 it('does not automatically reclaim uncertain claimed requests even after repeated delivery',async()=>{
  const row={discord_user_id:scope.discordUserId,player_id:scope.playerId,action:scope.action,
   queue_key:scope.queueKey,state:'claimed',response_json:null};
  const query=vi.fn(async(sql:string)=>{
   if(sql.includes('INSERT INTO'))return {rowCount:0,rows:[]};
   if(sql.includes('SELECT discord_user_id'))return {rowCount:1,rows:[row]};
   return {rowCount:0,rows:[]};
  });
  const ledger=new PostgresDevelopmentCommandReceipts({connect:async()=>({query,release:()=>{}}),query} as never);
  for(let n=0;n<3;n++)expect(await ledger.claim(scope)).toEqual({kind:'pending'});
  expect(query.mock.calls.filter(c=>String(c[0]).trimStart().startsWith('UPDATE '))).toHaveLength(0);
 });
});
