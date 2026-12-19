import type { DatabasePool } from './pool.js';
import { appendLifecycleEvent } from './lifecycle-outbox.js';

const key=(v:string)=>/^[A-Za-z0-9._:-]{1,120}$/.test(v);
export type DevelopmentScrimCompletion={scrimId:string;status:'active'|'submitted';changed:boolean;activationConfirmed:boolean;backendClosed:boolean;competitiveCreditConfirmed:false};

// Trusted coordinator operator only. Completion is a request to close intake,
// not a verified result, provider room operation, or competitive award.
export async function completeDevelopmentScrim(pool:DatabasePool,args:{leagueId:string;scrimId:string;confirm:boolean}):Promise<DevelopmentScrimCompletion>{
 if(!key(args.leagueId)||!key(args.scrimId))throw Error('Invalid scrim scope');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const {rows}=await client.query<{status:string;policy:string;registered_at:Date|null;confirmed_at:Date|null;closed_at:Date|null}>(`
    SELECT s.status,r.policy,r.registered_at,a.confirmed_at,r.closed_at
    FROM scrim_sessions s JOIN scrim_recording_sync r ON r.scrim_id=s.id
    JOIN scrim_plan_reservations p ON p.scrim_id=s.id AND p.cancelled_at IS NULL
    JOIN scrim_activation_delivery a ON a.scrim_id=s.id AND a.plan_sha256=p.plan_sha256 AND a.started_at=s.started_at
    WHERE s.league_id=$1 AND s.id=$2 FOR UPDATE OF s`,[args.leagueId,args.scrimId]);
  const row=rows[0];
  if(!row||row.policy!=='development'||!row.registered_at||!['active','submitted'].includes(row.status))throw Error('Registered development scrim required');
  if(args.confirm&&!row.confirmed_at)throw Error('Backend activation not confirmed');
  let changed=false;
  if(args.confirm&&row.status==='active'){
   const at=new Date();
   const updated=await client.query("UPDATE scrim_sessions SET status='submitted' WHERE league_id=$1 AND id=$2 AND status='active' RETURNING id",[args.leagueId,args.scrimId]);
   if(updated.rowCount!==1)throw Error('Scrim completion changed');
   await appendLifecycleEvent(client,args.leagueId,'scrim.submitted',args.scrimId,{source:'development_operator',competitiveCreditConfirmed:false},at);
   changed=true;
  }
  await client.query('COMMIT');
  return {scrimId:args.scrimId,status:changed?'submitted':row.status as 'active'|'submitted',changed,activationConfirmed:!!row.confirmed_at,backendClosed:!!row.closed_at,competitiveCreditConfirmed:false};
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
