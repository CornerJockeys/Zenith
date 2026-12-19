// Run from a trusted operations shell with all provider workers stopped.
// No provider client is initialized; the only mutation is local uncertainty.
import {createPool} from '../src/persistence/pool.js';
import {RoomInterruptionReview} from '../src/integrations/room-interruption-review.js';
import {TM_LEAGUE_CONFIG} from '../src/generated/league-config.generated.js';
const [operation,id,requestId,confirmation]=process.argv.slice(2);
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const leagueId=TM_LEAGUE_CONFIG.league.id;
if(!key(id)||!['inspect','mark-interrupted'].includes(operation??''))throw Error('Usage: room:interruption inspect PLAN_ID | mark-interrupted SCRIM_ID REQUEST_ID --workers-stopped');
const pool=createPool(),reviews=new RoomInterruptionReview(pool);
try{
 if(operation==='inspect')console.log(JSON.stringify(await reviews.inspect(leagueId,id),null,2));
 else{
  if(!key(requestId)||confirmation!=='--workers-stopped')throw Error('Explicit stopped-worker confirmation required');
  const base=new URL(process.env.TM_LEAGUE_API_BASE_URL??''),token=process.env.SCRIM_COORDINATOR_TOKEN?.trim()??'';
  if(base.protocol!=='https:'||base.username||base.password||token.length<32)throw Error('Invalid coordinator configuration');
  const response=await fetch(new URL('/v1/internal/scrim-intake/'+encodeURIComponent(id)+'/room-interruption-authorization',base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({requestId})});
  if(!response.ok)throw Error('Room interruption authorization unavailable');
  const a=await response.json() as Record<string,unknown>;
  if(a.leagueId!==leagueId||a.scrimId!==id||a.requestId!==requestId||a.operation!=='mark_interrupted'||a.providerWriteAllowed!==false||a.createAllowed!==false||!key(a.planId)||typeof a.expectedJournalId!=='string'||typeof a.scopeToken!=='string'||typeof a.reason!=='string'||typeof a.actorTmidNumber!=='number'||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||typeof a.expiresAt!=='number')throw Error('Invalid interruption authorization response');
  const result=await reviews.markInterrupted({leagueId,planId:a.planId,requestId,expectedJournalId:a.expectedJournalId,operatorId:'TM'+a.actorTmidNumber,reason:a.reason,confirm:true,workersQuiesced:true,authorizedScope:{scrimId:id,scopeToken:a.scopeToken,expiresAt:a.expiresAt}});
  console.log(JSON.stringify({planId:result.planId,requestId:result.requestId,disposition:result.disposition,recoveryPossible:result.recoveryPossible,createAllowed:false},null,2));
 }
}catch{console.error('Room interruption operation refused or unavailable; inspect current state before retry.');process.exitCode=1;}
finally{await pool.end();}
