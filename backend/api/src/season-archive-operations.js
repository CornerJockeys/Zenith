import {readSeasonClosingArchive} from './season-closing-record.js';
import {deliverSeasonRatingArchive} from './season-archive-delivery.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const MAX_ATTEMPTS=5,LEASE=300;
const allowed=env=>env?.ZENITH_COMPETITION_ENVIRONMENT==='production'&&!env.TEST_CONTROL_DB&&!env.TEST_RECORDINGS_BUCKET&&env.SEASON_ARCHIVE_DELIVERY_ENABLED==='true'&&!!env.OPS_CONTROL_DB&&!!env.RECORDINGS_BUCKET;
const args=a=>[a.leagueId,a.seasonId,a.revision];
const get=(db,a)=>db.prepare('SELECT * FROM season_archive_requests WHERE league_id=? AND season_id=? AND revision=?').bind(...args(a)).first();
const publicRequest=r=>r?{status:r.status,attempts:r.attempts,nextAttemptAt:r.next_attempt_at,completedAt:r.completed_at}:null;
async function admin(db,a){
 if(!key(a?.leagueId)||!key(a?.seasonId)||a.revision!==1||!int(a.actorTmidNumber,1))fail('invalid_season_archive_request');
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number WHERE a.league_id=? AND a.tmid_number=? AND a.status='active' AND p.membership_status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail('league_admin_required');
}
export async function readSeasonArchiveRequest(db,a){
 await admin(db,a);
 const closing=await db.prepare('SELECT 1 AS ok FROM season_closing_records WHERE league_id=? AND season_id=? AND revision=?').bind(...args(a)).first();
 return {closingRecordExists:!!closing,request:publicRequest(await get(db,a))};
}
export async function requestSeasonArchive(env,a,{now=clock()}={}){
 if(!allowed(env)||env.SEASON_ARCHIVE_COMMAND_ENABLED!=='true')fail('season_archive_delivery_disabled');
 if(a?.confirm!==true||!int(now,1))fail('invalid_season_archive_request');
 const db=env.OPS_CONTROL_DB;await admin(db,a);
 // Recompute and verify record and source fence before queueing. No data or
 // destination overrides accepted from Discord. Recheck authority in SQL.
 await readSeasonClosingArchive(db,a);
 const old=await get(db,a);
 if(old&&old.status!=='failed')return publicRequest(old);
 if(old){
  await db.prepare(`UPDATE season_archive_requests SET status='pending',attempts=0,next_attempt_at=?,last_requested_by_tmid_number=?,last_requested_at=?
  WHERE league_id=? AND season_id=? AND revision=? AND status='failed'`).bind(now,a.actorTmidNumber,now,...args(a)).run();
 }else{
  await db.prepare(`INSERT INTO season_archive_requests(league_id,season_id,revision,requested_by_tmid_number,last_requested_by_tmid_number,requested_at,last_requested_at,status,next_attempt_at)
 VALUES(?,?,?,?,?,?,?,'pending',?) ON CONFLICT(league_id,season_id,revision) DO NOTHING`).bind(...args(a),a.actorTmidNumber,a.actorTmidNumber,now,now,now).run();
 }
 return publicRequest(await get(db,a));
}
// One bounded job per tick. Lease token fences stale workers; external delivery
// itself is create-only and checks its own receipts after retries.
export async function processSeasonArchiveRequests(env,leagueId,{now=clock(),finishClock=clock,deliver=deliverSeasonRatingArchive}={}){
 if(!allowed(env)||!key(leagueId)||!int(now,1))return {status:'disabled'};
 const db=env.OPS_CONTROL_DB;
 // A final abandoned lease becomes a manual-retry case instead of stranding it.
 await db.prepare("UPDATE season_archive_requests SET status='failed',lease_token=NULL,lease_until=0 WHERE league_id=? AND status='running' AND lease_until<=? AND attempts>=?").bind(leagueId,now,MAX_ATTEMPTS).run();
 const r=await db.prepare(`SELECT * FROM season_archive_requests WHERE league_id=? AND attempts<? AND
 ((status IN('pending','retry') AND next_attempt_at<=?) OR (status='running' AND lease_until<=?))
 ORDER BY next_attempt_at,season_id,revision LIMIT 1`).bind(leagueId,MAX_ATTEMPTS,now,now).first();
 if(!r)return {status:'idle'};
 const a={leagueId,seasonId:r.season_id,revision:r.revision},token=crypto.randomUUID(),claimed=await db.prepare(`UPDATE season_archive_requests SET status='running',attempts=attempts+1,lease_token=?,lease_until=?
 WHERE league_id=? AND season_id=? AND revision=? AND attempts=? AND
 ((status IN('pending','retry') AND next_attempt_at<=?) OR (status='running' AND lease_until<=?))`).bind(token,now+LEASE,...args(a),r.attempts,now,now).run();
 if(Number(claimed.meta?.changes??claimed.changes??0)!==1)return {status:'busy'};
 try{
  const result=await deliver(db,env.RECORDINGS_BUCKET,env,a);
  if(result?.r2!=='verified'||result?.github!=='verified')fail('season_archive_delivery_unconfirmed');
  const done=await db.prepare("UPDATE season_archive_requests SET status='complete',completed_at=?,lease_token=NULL,lease_until=0 WHERE league_id=? AND season_id=? AND revision=? AND status='running' AND lease_token=?").bind(Math.max(now,finishClock()),...args(a),token).run();
  return {status:Number(done.meta?.changes??done.changes??0)===1?'complete':'lease_lost'};
 }catch{
  const attempt=r.attempts+1,status=attempt>=MAX_ATTEMPTS?'failed':'retry',retryAt=Math.max(now,finishClock())+Math.min(21600,300*2**(attempt-1));
  const done=await db.prepare("UPDATE season_archive_requests SET status=?,next_attempt_at=?,lease_token=NULL,lease_until=0 WHERE league_id=? AND season_id=? AND revision=? AND status='running' AND lease_token=?").bind(status,retryAt,...args(a),token).run();
  return {status:Number(done.meta?.changes??done.changes??0)===1?status:'lease_lost'};
 }
}
// Weekly is a separate live-statistics export, never a request to finalize a
// season. ET date keys are stable across daylight-saving transitions.
export function weeklyArchiveSchedule(env,now=clock()){
 if(!int(now,1))fail('invalid_weekly_archive_schedule');
 const day=String(env?.SEASON_WEEKLY_ARCHIVE_DAY_ET??'1'),hour=String(env?.SEASON_WEEKLY_ARCHIVE_HOUR_ET??'12'),minute=String(env?.SEASON_WEEKLY_ARCHIVE_MINUTE_ET??'0');
 if(!/^[0-6]$/.test(day)||!/^\d{1,2}$/.test(hour)||!/^\d{1,2}$/.test(minute)||!int(Number(hour),0,23)||!int(Number(minute),0,59))fail('invalid_weekly_archive_schedule');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now*1000)).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));
 const date=new Date(Date.UTC(parts.year,parts.month-1,parts.day)),elapsed=(date.getUTCDay()-Number(day)+7)%7;
 const before=parts.hour*60+parts.minute<Number(hour)*60+Number(minute);
 const last=new Date(date.getTime()-(elapsed===0&&before?7:elapsed)*86400000);
 return {weekdayEt:Number(day),hourEt:Number(hour),minuteEt:Number(minute),latestDueDate:last.toISOString().slice(0,10),nextDueDate:new Date(last.getTime()+7*86400000).toISOString().slice(0,10),timezone:'America/New_York',enabled:env?.SEASON_WEEKLY_ARCHIVE_ENABLED==='true',available:false,blocker:'weekly_statistics_archive_not_commissioned'};
}
