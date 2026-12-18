import type {DatabasePool} from './pool.js';
import type {DevelopmentCommand} from '../integrations/development-command-protocol.js';

// This ledger reserves one durable request identity. It MUST NOT be treated as
// exactly-once execution until queue effects and completion receipts share a
// transaction. Ambiguous claimed requests stay blocked (no automatic reclaim).
type Mutation=Extract<DevelopmentCommand['action'],'join'|'leave'|'retry'|'checkin'>;
export type ReceiptScope={
 leagueId:string;requestId:string;discordUserId:string;playerId:string;
 action:Mutation;queueKey:string|null;
};
export type ReceiptClaim=
 | {kind:'reserved'}
 | {kind:'pending'}
 | {kind:'replayed';result:Record<string,unknown>}
 | {kind:'conflict'};

const uuid=(x:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const key=(x:string)=>/^[A-Za-z0-9._:-]{1,120}$/.test(x)&&x!=='.'&&x!=='..';
export function validReceiptScope(s:ReceiptScope):boolean{
 return key(s.leagueId)&&uuid(s.requestId)&&/^\d{17,20}$/.test(s.discordUserId)&&
  /^TM[1-9]\d*$/.test(s.playerId)&&Number.isSafeInteger(Number(s.playerId.slice(2)))&&
  ['join','leave','retry','checkin'].includes(s.action)&&
  (s.action==='checkin'?s.queueKey===null:typeof s.queueKey==='string'&&key(s.queueKey));
}
type Row={
 discord_user_id:string;player_id:string;action:Mutation;queue_key:string|null;
 state:'claimed'|'completed';response_json:Record<string,unknown>|null
};
export class PostgresDevelopmentCommandReceipts{
 constructor(private readonly pool:DatabasePool){}
 async claim(s:ReceiptScope):Promise<ReceiptClaim>{
  if(!validReceiptScope(s))throw Error('invalid_development_command_scope');
  const c=await this.pool.connect();
  try{
   await c.query('BEGIN');
   const inserted=await c.query(
    `INSERT INTO development_command_receipts(league_id,request_id,discord_user_id,player_id,action,queue_key)
      VALUES($1,$2::uuid,$3,$4,$5,$6)
      ON CONFLICT (league_id,request_id) DO NOTHING RETURNING request_id`,
    [s.leagueId,s.requestId,s.discordUserId,s.playerId,s.action,s.queueKey]
   );
   if(inserted.rowCount===1){await c.query('COMMIT');return {kind:'reserved'};}
   const found=await c.query<Row>(
    `SELECT discord_user_id,player_id,action,queue_key,state,response_json
       FROM development_command_receipts WHERE league_id=$1 AND request_id=$2::uuid FOR UPDATE`,
    [s.leagueId,s.requestId]
   );
   const r=found.rows[0];await c.query('COMMIT');
   if(!r)return {kind:'pending'}; // Conservatively deny on an unexpected concurrent state.
   if(r.discord_user_id!==s.discordUserId||r.player_id!==s.playerId||
     r.action!==s.action||r.queue_key!==s.queueKey)return {kind:'conflict'};
   return r.state==='completed'&&r.response_json&&typeof r.response_json==='object'&&!Array.isArray(r.response_json)
    ?{kind:'replayed',result:r.response_json}:{kind:'pending'};
  }catch(e){await c.query('ROLLBACK');throw e;}
  finally{c.release();}
 }
 async complete(s:ReceiptScope,result:Record<string,unknown>):Promise<void>{
  if(!validReceiptScope(s)||!result||typeof result!=='object'||Array.isArray(result)||
     JSON.stringify(result).length>2048)throw Error('invalid_development_command_result');
  const x=await this.pool.query(
   `UPDATE development_command_receipts SET state='completed',response_json=$7::jsonb,completed_at=now()
    WHERE league_id=$1 AND request_id=$2::uuid AND discord_user_id=$3 AND player_id=$4
      AND action=$5 AND queue_key IS NOT DISTINCT FROM $6 AND state='claimed'
    RETURNING request_id`,
   [s.leagueId,s.requestId,s.discordUserId,s.playerId,s.action,s.queueKey,JSON.stringify(result)]
  );
  if(x.rowCount!==1)throw Error('development_command_receipt_not_completable');
 }
}
