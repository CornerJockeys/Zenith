import type {ResolvedPlayerIdentity} from '../core/player-identity.js';

// A *protocol*, not a public endpoint. The canonical signed Discord Worker
// must authorize each invocation; the coordinator must independently re-bind
// the Discord actor before consulting PostgreSQL. No client-selected TMID.
export const DEVELOPMENT_COMMAND_SCHEMA='zenith.development-queue-command.v1';
export type DevelopmentAction='status'|'join'|'leave'|'retry'|'checkin';
export interface DevelopmentCommand {
  schema:typeof DEVELOPMENT_COMMAND_SCHEMA;
  leagueId:string;
  discordUserId:string;
  requestId:string;
  action:DevelopmentAction;
  queueKey:string|null;
}
export interface DevelopmentCommandScope {
  leagueId:string;
  queueKey:string;
  environment:'testing'|'production-pilot';
}
export type DevelopmentCommandValidation=
  | {ok:true;command:DevelopmentCommand}
  | {ok:false;error:'invalid_command'|'unavailable'};

const snowflake=(v:unknown)=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const key=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(v)&&v!=='.'&&v!=='..';

export function validateDevelopmentCommand(input:unknown,scope:DevelopmentCommandScope):DevelopmentCommandValidation {
  if(!(scope.environment==='testing'&&scope.queueKey!=='pilot'||scope.environment==='production-pilot'&&scope.queueKey==='pilot')||!key(scope.leagueId)||!key(scope.queueKey))return {ok:false,error:'unavailable'};
  if(!input||typeof input!=='object'||Array.isArray(input))return {ok:false,error:'invalid_command'};
  const v=input as Record<string,unknown>;
  if(Object.keys(v).sort().join(',')!=='action,discordUserId,leagueId,queueKey,requestId,schema'||
    v.schema!==DEVELOPMENT_COMMAND_SCHEMA||v.leagueId!==scope.leagueId||
    !snowflake(v.discordUserId)||!uuid(v.requestId)||
    typeof v.action!=='string'||!['status','join','leave','retry','checkin'].includes(v.action)||
    (['join','leave','retry'].includes(v.action)?v.queueKey!==scope.queueKey:v.queueKey!==null))
    return {ok:false,error:'invalid_command'};
  return {ok:true,command:v as unknown as DevelopmentCommand};
}

export async function resolveDevelopmentActor(
  command:DevelopmentCommand,
  resolve:(discordId:string)=>Promise<ResolvedPlayerIdentity|null>,
):Promise<ResolvedPlayerIdentity|null>{
  const actor=await resolve(command.discordUserId);
  if(!actor||actor.discordId!==command.discordUserId||!/^TM[1-9]\d*$/.test(actor.playerId)||
    !Number.isSafeInteger(Number(actor.playerId.slice(2))))return null;
  return actor;
}

// Mutations are not wired until a PostgreSQL-backed idempotency/recovery
// contract is accepted. A timeout/replayed Discord interaction must never
// join the same actor to a second queue after the first formed a scrim.
export function requiresDurableDeduplication(action:DevelopmentAction):boolean {
  return action!=='status';
}
