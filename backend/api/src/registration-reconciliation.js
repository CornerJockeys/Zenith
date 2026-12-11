import { reconcileCommunityMembershipPage, reconcileKnownCommunityMembersPage } from "./community-membership.js";
import { syncRegisteredRole } from "./discord-role-sync.js";
const now=()=>Math.floor(Date.now()/1000);
async function registeredPage(env,db,leagueId,after){
  const rows=(await db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND tmid_number>? ORDER BY tmid_number LIMIT 5").bind(leagueId,Number(after)).all()).results??[];
  let failures=0;
  for(const row of rows){
    const result=await syncRegisteredRole(env,db,leagueId,Number(row.tmid_number));
    if(result?.failed)failures++;
  }
  return {ok:failures===0,complete:rows.length<5,nextAfter:rows.length<5?null:String(rows.at(-1).tmid_number),error:failures?"registered_role_sync_failed":null};
}
export async function processRegistrationReconciliation(env,db,leagueId){
  // Explicit commissioning gate. Never contact the production guild from testing.
  if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.REGISTRATION_RECONCILIATION_ENABLED!=="true"||!db)return {skipped:true};
  const tasks=["discover","known","registered"];
  const results=[];
  for(const task of tasks){
    const time=now(), token=crypto.randomUUID();
    await db.prepare("INSERT INTO registration_reconciliation_progress(league_id,task) VALUES(?,?) ON CONFLICT DO NOTHING").bind(leagueId,task).run();
    const lease=await db.prepare("UPDATE registration_reconciliation_progress SET lease_until=?,lease_token=? WHERE league_id=? AND task=? AND next_run_at<=? AND lease_until<=?").bind(time+240,token,leagueId,task,time,time).run();
    if(Number(lease?.meta?.changes??0)!==1)continue;
    const row=await db.prepare("SELECT cursor FROM registration_reconciliation_progress WHERE league_id=? AND task=? AND lease_token=?").bind(leagueId,task,token).first();
    if(!row)continue;
    let result;
    try{
      result=task==="discover"?await reconcileCommunityMembershipPage(env,db,leagueId,{after:row.cursor,limit:10}):
        task==="known"?await reconcileKnownCommunityMembersPage(env,db,leagueId,{after:row.cursor,limit:5}):
        await registeredPage(env,db,leagueId,row.cursor);
    }catch{result={ok:false,error:"registration_reconciliation_unavailable"};}
    const finished=now(), complete=result.ok&&result.complete;
    // Failed pages are retried. Registered writes are idempotent desired-state operations.
    await db.prepare(`UPDATE registration_reconciliation_progress SET cursor=?,next_run_at=?,lease_until=0,lease_token=NULL,
      last_completed_at=CASE WHEN ?=1 THEN ? ELSE last_completed_at END,last_error=?
      WHERE league_id=? AND task=? AND lease_token=?`)
      .bind(result.ok?(complete?"0":String(result.nextAfter)):row.cursor,finished+(complete?3600:300),Number(Boolean(complete)),finished,result.ok?null:result.error??"reconciliation_failed",leagueId,task,token).run();
    results.push({task,ok:result.ok,complete:Boolean(complete)});
  }
  return {results};
}
