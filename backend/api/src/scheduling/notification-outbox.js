import {notifyScheduleProposal,notifyScheduleRejected,notifyScheduleCommitted,notifyScheduleOverride,notifySchedulePostponed,notifyScheduleOverdue} from "../match-discord.js";
import {notifyAvailability,currentAvailabilityNotice,availabilityDiscordEnabled} from "./availability-notices.js";
import {getMatchSchedulingWindow} from "./windows.js";
const handlers={proposed:notifyScheduleProposal,rejected:notifyScheduleRejected,committed:notifyScheduleCommitted,override:notifyScheduleOverride,postponed:notifySchedulePostponed,overdue:notifyScheduleOverdue,availability:notifyAvailability};
export function queueScheduleNotice(db,{eventId,leagueId,matchId,version,kind,payload,now,guard="1=1",args=[]}){
 if(!Object.hasOwn(handlers,kind))throw Error("invalid_schedule_notice");
 return db.prepare(`INSERT OR IGNORE INTO schedule_notification_outbox(event_id,league_id,match_id,schedule_version,kind,payload_json,next_attempt_at,created_at) SELECT ?,?,?,?,?,?,?,? WHERE ${guard}`).bind(eventId,leagueId,matchId,version,kind,JSON.stringify({...payload,matchId}),now,now,...args);
}
async function isCurrent(db,row,payload,now){
 const m=await db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(row.league_id,row.match_id).first();
 if(!m||Number(m.schedule_version)!==Number(row.schedule_version))return false;
 if(row.kind==="override"&&payload.cancelled===true)return m.status==="cancelled";
 if(["played","cancelled"].includes(m.status))return false;
 if(await db.prepare("SELECT 1 AS found FROM match_outcome_events WHERE league_id=? AND match_id=?").bind(row.league_id,row.match_id).first())return false;
 if(row.kind==="proposed"||row.kind==="rejected"){
  const p=await db.prepare("SELECT status,proposed_start_at,base_schedule_version FROM match_schedule_proposals WHERE league_id=? AND match_id=? AND proposal_id=?").bind(row.league_id,row.match_id,payload.proposalId).first();
  if(!p||Number(p.base_schedule_version)!==Number(row.schedule_version))return false;
  return row.kind==="proposed"?p.status==="open"&&Number(p.proposed_start_at)>now:p.status==="rejected";
 }
 if(row.kind==="availability")return Boolean(await currentAvailabilityNotice(db,row.league_id,payload,now));
 if(row.kind==="overdue"){
  const w=await getMatchSchedulingWindow(db,row.league_id,m,now);
  return w.state==="overdue"&&w.effective.deadlineAt===payload.deadlineAt&&w.calendarRevision===payload.calendarRevision;
 }
 return row.kind==="postponed"?m.scheduled_start_at==null:Number(m.scheduled_start_at)===Number(payload.scheduledStartAt);
}
export async function deliverScheduleNotices(env,db,leagueId,{now=Math.floor(Date.now()/1000),limit=20,send=null}={}){
 if(!db||env?.ZENITH_COMPETITION_ENVIRONMENT==="testing")return {sent:0,skipped:0,retried:0,failed:0};
 const result={sent:0,skipped:0,retried:0,failed:0};
 const {results}=await db.prepare("SELECT * FROM schedule_notification_outbox WHERE league_id=? AND state='pending' AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_attempt_at,event_id LIMIT ?").bind(leagueId,now,now,Math.max(1,Math.min(20,Number(limit)||20))).all();
 for(const row of results??[]){
  const lease=crypto.randomUUID();
  const claim=await db.prepare("UPDATE schedule_notification_outbox SET lease_token=?,lease_until=?,attempts=attempts+1 WHERE event_id=? AND league_id=? AND state='pending' AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?)").bind(lease,now+120,row.event_id,leagueId,now,now).run();
  if(!claim.meta?.changes)continue;
  const attempts=Number(row.attempts)+1;
  let state="pending",error=null,next=now+Math.min(3600,30*2**Math.min(attempts-1,7));
  try{
   const payload=JSON.parse(row.payload_json);
   if((row.kind==="availability"&&!availabilityDiscordEnabled(env))||!await isCurrent(db,row,payload,now)){state="skipped";error="superseded";}
   else{
    if(row.kind==="committed"){
     const votes=await db.prepare("SELECT tmid_number,authority FROM match_schedule_acknowledgements WHERE league_id=? AND proposal_id=? AND response='accepted'").bind(leagueId,payload.proposalId).all();
     payload.acceptedByTmidNumbers=(votes.results??[]).map(v=>Number(v.tmid_number));
     payload.administratorAssisted=(votes.results??[]).some(v=>v.authority==="administrator");
    }
    const notice=send?await send(row.kind,payload):await handlers[row.kind]({...env,SCHEDULE_OUTBOX_DELIVERY:true,OPERATIONAL_DELIVERY_KEY:row.event_id},db,leagueId,payload);
    if(notice?.posted)state="sent";
    else if(notice?.skipped){state="skipped";error=notice.error??"notification_not_configured";}
    else error="delivery_failed";
   }
  }catch{error="delivery_failed";}
  if(state==="pending"&&attempts>=12)state="failed";
  const updated=await db.prepare("UPDATE schedule_notification_outbox SET state=?,next_attempt_at=?,last_error=?,completed_at=?,lease_token=NULL,lease_until=NULL WHERE event_id=? AND league_id=? AND lease_token=?").bind(state,next,error,state==="pending"?null:now,row.event_id,leagueId,lease).run();
  if(updated.meta?.changes)result[state==="pending"?"retried":state]++;
 }
 return result;
}
export async function queueOverdueSchedules(db,leagueId,now=Math.floor(Date.now()/1000)){
 if(!db)return {queued:0};
 // Only active-season unresolved unscheduled matches; deadline identity prevents repeated notices.
 const {results}=await db.prepare(`SELECT m.*,c.revision AS calendar_revision,COALESCE(p.deadline_at,CAST(json_extract(w.value,'$.deadlineAt') AS INTEGER)) AS deadline
 FROM matches m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id
 JOIN season_calendar_revisions c ON c.league_id=m.league_id AND c.season_id=m.season_id AND c.revision=(SELECT MAX(x.revision) FROM season_calendar_revisions x WHERE x.league_id=c.league_id AND x.season_id=c.season_id)
 JOIN json_each(c.config_json,'$.weeks') w ON json_extract(w.value,'$.key')=m.round_key AND json_extract(w.value,'$.kind')='regular'
 LEFT JOIN match_schedule_postponements p ON p.league_id=m.league_id AND p.match_id=m.match_id AND p.schedule_version=(SELECT MAX(y.schedule_version) FROM match_schedule_postponements y WHERE y.league_id=m.league_id AND y.match_id=m.match_id)
 WHERE m.league_id=? AND s.status='active' AND m.stage='regular' AND m.status IN('unscheduled','proposal_open') AND m.scheduled_start_at IS NULL
 AND COALESCE(p.deadline_at,CAST(json_extract(w.value,'$.deadlineAt') AS INTEGER))<=?
 AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)
 AND NOT EXISTS(SELECT 1 FROM schedule_notification_outbox n WHERE n.event_id='overdue:'||m.league_id||':'||m.match_id||':'||m.schedule_version||':'||c.revision||':'||COALESCE(p.deadline_at,CAST(json_extract(w.value,'$.deadlineAt') AS INTEGER)))
 ORDER BY deadline,m.match_id LIMIT 20`).bind(leagueId,now).all();
 let queued=0;
 for(const m of results??[]){
  const deadlineAt=Number(m.deadline),calendarRevision=Number(m.calendar_revision),version=Number(m.schedule_version);
  const write=await queueScheduleNotice(db,{eventId:"overdue:"+leagueId+":"+m.match_id+":"+version+":"+calendarRevision+":"+deadlineAt,leagueId,matchId:m.match_id,version,kind:"overdue",payload:{deadlineAt,calendarRevision},now,guard:"EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND schedule_version=? AND status IN('unscheduled','proposal_open') AND scheduled_start_at IS NULL)",args:[leagueId,m.match_id,version]}).run();
  queued+=Number(write.meta?.changes??0);
 }
 return {queued};
}
