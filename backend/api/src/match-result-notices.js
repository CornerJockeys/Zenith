import {readMatchOfficialResultStatus} from "./match-official-result-status.js";
import {notifyMatchResultLifecycle} from "./match-discord.js";
const MAX=8;
// Initial NCP decisions already have a notification. Only a publication or
// a later correction/withdrawal produces a new lifecycle notice.
// Scope to a unique, source-pinned event; current revisions collapse
// superseded transitions, never send historical backfill automatically.
const candidates=`
 SELECT e.league_id,e.match_id,e.event_id,
 COALESCE(c.revision,0) AS correction_revision,COALESCE(r.revision,0) AS result_revision,
 CASE WHEN w.event_id IS NULL THEN 0 ELSE 1 END AS withdrawn,
 json_array(e.event_id,COALESCE(c.revision,0),COALESCE(r.revision,0),CASE WHEN w.event_id IS NULL THEN 0 ELSE 1 END) AS notice_key,
 MAX(e.source_recorded_at,COALESCE(c.recorded_at,0),COALESCE(r.recorded_at,0),COALESCE(w.recorded_at,0)) AS at
 FROM league_competition_events e
 LEFT JOIN current_competition_correction_reviews c ON c.league_id=e.league_id AND c.target_kind='match' AND c.target_id=e.match_id
 LEFT JOIN current_match_result_replacements r ON r.event_id=e.event_id
 LEFT JOIN ncp_withdrawal_decisions w ON w.event_id=e.event_id
 WHERE e.league_id=? AND e.scope_origin='at_source'
 AND (e.source_kind='publication' OR c.revision IS NOT NULL OR w.event_id IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM league_competition_events other WHERE other.league_id=e.league_id AND other.match_id=e.match_id AND other.event_id<>e.event_id)
`;
const counters=()=>({queued:0,sent:0,skipped:0,retried:0,failed:0,uncertain:0});
export async function processMatchResultNotices(env,db,bucket,leagueId,{now=Math.floor(Date.now()/1000),limit=12,send=null}={}){
 const result=counters(),since=Number(env?.ZENITH_MATCH_RESULT_NOTICES_SINCE??0);
 // No activation by code deployment; explicit production gate and cutoff.
 if(!db||env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.ZENITH_MATCH_RESULT_NOTICES_ENABLED!=="true"||!Number.isSafeInteger(since)||since<1||since>now)return result;
 if(!Number.isSafeInteger(now)||now<1||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error("invalid_result_notice_scope");
 const insert=await db.prepare("INSERT OR IGNORE INTO match_result_notices(league_id,match_id,notice_key,event_id,correction_revision,result_revision,withdrawn,next_attempt_at,created_at) SELECT c.league_id,c.match_id,c.notice_key,c.event_id,c.correction_revision,c.result_revision,c.withdrawn,?,? FROM ("+candidates+") c WHERE c.at>=? AND c.at<=? AND NOT EXISTS(SELECT 1 FROM match_result_notices n WHERE n.league_id=c.league_id AND n.notice_key=c.notice_key) ORDER BY c.at,c.event_id LIMIT 40").bind(now,now,leagueId,since,now).run();
 result.queued=Number(insert.meta?.changes??0);
 // Crash after crossing the send boundary is ambiguous even if no POST
 // actually left the process. Require operator review, not automatic retry.
 const expired=await db.prepare("UPDATE match_result_notices SET state='uncertain',last_error='delivery_lease_expired',completed_at=?,lease_token=NULL,lease_until=NULL WHERE league_id=? AND state='sending' AND lease_until<=?").bind(now,leagueId,now).run();
 result.uncertain=Number(expired.meta?.changes??0);
 const exhausted=await db.prepare("UPDATE match_result_notices SET state='failed',last_error='attempt_limit_reached',completed_at=?,lease_token=NULL,lease_until=NULL WHERE league_id=? AND state='pending' AND attempts>=? AND (lease_until IS NULL OR lease_until<=?)").bind(now,leagueId,MAX,now).run();result.failed=Number(exhausted.meta?.changes??0);
 const due=(await db.prepare("SELECT * FROM match_result_notices WHERE league_id=? AND state='pending' AND attempts<? AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_attempt_at,event_id,notice_key LIMIT ?").bind(leagueId,MAX,now,now,limit).all()).results??[];
 for(const row of due){
  const token=crypto.randomUUID(),attempt=row.attempts+1,keys=[leagueId,row.notice_key];
  const claim=await db.prepare("UPDATE match_result_notices SET attempts=attempts+1,lease_token=?,lease_until=? WHERE league_id=? AND notice_key=? AND state='pending' AND attempts=? AND (lease_until IS NULL OR lease_until<=?)").bind(token,now+120,...keys,row.attempts,now).run();
  if(!claim.meta?.changes)continue;
  let state="pending",error="result_unconfirmed",crossed=false;
  const current=()=>db.prepare("SELECT c.notice_key FROM ("+candidates+") c WHERE c.notice_key=? AND c.match_id=? AND c.at>=? AND c.at<=?").bind(leagueId,row.notice_key,row.match_id,since,now).first();
  try{
   if(!await current()){state="skipped";error="superseded";}
   else{
    const r=await readMatchOfficialResultStatus(db,bucket,{leagueId,matchId:row.match_id});
    if(!await current()){state="skipped";error="superseded";}
    else if(r?.eventId===row.event_id&&r.resultRevision===row.result_revision&&
      ["resolved","under_review","withdrawn_unresolved"].includes(r.status)&&
      (r.status!=="resolved"||["home","away","draw"].includes(r.matchOutcome))&&
      (row.withdrawn===1)===(r.status==="withdrawn_unresolved")){
     const guard=await db.prepare("UPDATE match_result_notices SET state='sending' WHERE league_id=? AND notice_key=? AND state='pending' AND lease_token=?").bind(...keys,token).run();
     if(!guard.meta?.changes)continue;
     crossed=true;
     const payload={matchId:row.match_id,noticeKey:row.notice_key,status:r.status,sourceKind:r.sourceKind,resultRevision:r.resultRevision,correctionRevision:row.correction_revision,matchOutcome:r.status==="resolved"?r.matchOutcome:null,adjudicated:r.adjudicated};
     const outcome=send?await send(payload):await notifyMatchResultLifecycle(env,db,leagueId,payload);
     state=["sent","skipped","failed","uncertain"].includes(outcome?.state)?outcome.state:outcome?.state==="retry"?"pending":"uncertain";
     error=state==="sent"?null:state==="pending"?"delivery_retry":state==="uncertain"?"delivery_unconfirmed":"delivery_not_completed";
    }
   }
  }catch{state=crossed?"uncertain":"pending";error=crossed?"delivery_unconfirmed":"result_read_failed";}
  if(state==="pending"&&attempt>=MAX)state="failed";
  const updated=await db.prepare("UPDATE match_result_notices SET state=?,last_error=?,next_attempt_at=?,completed_at=?,lease_token=NULL,lease_until=NULL WHERE league_id=? AND notice_key=? AND lease_token=?").bind(state,error,now+Math.min(3600,30*2**Math.min(attempt-1,7)),state==="pending"?null:now,...keys,token).run();
  if(updated.meta?.changes)result[state==="pending"?"retried":state]++;
 }
 return result;
}
