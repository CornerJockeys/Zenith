import type {QueueService} from '../core/queue-service.js';
import type {ResolvedPlayerIdentity} from '../core/player-identity.js';
import type {PostgresDevelopmentCommandReceipts,ReceiptScope} from '../persistence/development-command-receipts.js';
import {resolveDevelopmentActor,type DevelopmentCommand} from './development-command-protocol.js';

interface Options {
 leagueId:string;
 queueKey:string;
 receipts:Pick<PostgresDevelopmentCommandReceipts,'claim'|'complete'>;
 queue:Pick<QueueService,'join'|'leave'|'retryFormation'|'checkInCurrent'>;
 resolve:(discordId:string)=>Promise<ResolvedPlayerIdentity|null>;
}

// Separate queue and receipt transactions intentionally fail closed on ambiguity.
// Never reclaim a pending receipt or retry a failed dispatch automatically.
export function createDevelopmentCommandExecutor(o:Options){
 return async(command:DevelopmentCommand):Promise<{status:number;body:Record<string,unknown>}>=>{
  const error=(status:number,code:string)=>({status,body:{error:code}});
  if(command.leagueId!==o.leagueId||command.action==='status'||
   (command.action==='checkin'?command.queueKey!==null:command.queueKey!==o.queueKey))
   return error(400,'invalid_command');
  const actor=await resolveDevelopmentActor(command,o.resolve);
  if(!actor)return error(403,'identity_unconfirmed');
  const scope:ReceiptScope={leagueId:command.leagueId,requestId:command.requestId,
   discordUserId:command.discordUserId,playerId:actor.playerId,action:command.action,queueKey:command.queueKey};
  const claim=await o.receipts.claim(scope);
  if(claim.kind==='conflict')return error(409,'request_conflict');
  if(claim.kind==='pending')return error(503,'request_pending_reconciliation');
  const fresh=await resolveDevelopmentActor(command,o.resolve);
  if(!fresh||fresh.playerId!==actor.playerId)return error(403,'identity_unconfirmed');
  if(claim.kind==='replayed')return {status:200,body:claim.result};
  const input={leagueId:o.leagueId,queueKey:o.queueKey,playerId:actor.playerId,discordUserId:command.discordUserId};
  try{
   let outcome:Record<string,unknown>;
   switch(command.action){
    case 'join': {
     const r=await o.queue.join(input);
     // A concurrent join can form an older FIFO group which excludes this actor.
     const formed=Boolean(r.formedScrim?.participants.some(p=>p.playerId===actor.playerId&&p.discordUserId===command.discordUserId));
     outcome={joined:true,formed,queueProgress:formed?{players:r.formedScrim!.participants.length,capacity:4}:r.queueProgress??null};
     break;
    }
    case 'retry': outcome={formed:Boolean(await o.queue.retryFormation(input))};break;
    case 'leave': outcome={left:await o.queue.leave(input.leagueId,input.queueKey,input.playerId)};break;
    case 'checkin': {const r=await o.queue.checkInCurrent(input.leagueId,input.playerId,input.discordUserId);outcome={sessionStatus:r.status};break;}
   }
   const body={schema:'zenith.development-command-result.v1',requestId:command.requestId,
    action:command.action,competitiveCreditConfirmed:false,...outcome};
   await o.receipts.complete(scope,body);
   return {status:200,body};
  }catch{return error(503,'request_pending_reconciliation');}
 };
}
