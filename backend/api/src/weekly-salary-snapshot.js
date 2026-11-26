// Weekly salary snapshots use calendar identity, not ISO week numbers or match rescheduling.
import {easternMidnight} from "./scheduling/season-structure.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function easternSalaryCutoff(local){
 if(typeof local!=="string"||!/^20\d{2}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(local))fail("invalid_salary_cutoff");
 const date=local.slice(0,10);
 try{easternMidnight(date);}catch{fail("invalid_salary_cutoff");}
 const utc=Date.parse(local+":00Z");
 const candidates=[4,5].map(h=>utc+h*3600000).filter(t=>{
  const p=Object.fromEntries(fmt.formatToParts(t).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute===local;
 });
 if(candidates.length!==1)fail("invalid_salary_cutoff"); // gaps and repeated local minutes fail closed
 return candidates[0]/1000;
}
function scope({leagueId,seasonId,calendarRevision,weekKey}){
 if(!key(leagueId)||!key(seasonId)||!int(calendarRevision,1)||!key(weekKey))fail("invalid_salary_snapshot_scope");
 return [leagueId,seasonId,calendarRevision,weekKey];
}
const where="league_id=? AND season_id=? AND calendar_revision=? AND week_key=?";
async function header(db,args){
 return db.prepare("SELECT * FROM weekly_salary_snapshots WHERE "+where).bind(...scope(args)).first();
}
function view(args,r){
 const {leagueId,seasonId,calendarRevision,weekKey}=args;
 return {schema:"zenith.weekly-salary-snapshot.v1",leagueId,seasonId,calendarRevision,weekKey,status:r?"captured":"missing",snapshot:r?{timeZone:"America/New_York",weekStartsAt:r.week_starts_at,weekEndsAt:r.week_ends_at,cutoffAt:r.cutoff_at,cutoffLocal:r.cutoff_local,createdAt:r.created_at,entryCount:r.entry_count}:null};
}
const entrySelect="SELECT e.tmid_number,h.revision,h.salary_half_units,h.effective_at FROM weekly_salary_snapshot_entries e JOIN player_salary_history h ON h.league_id=e.league_id AND h.season_id=e.season_id AND h.tmid_number=e.tmid_number AND h.revision=e.salary_revision WHERE e.league_id=? AND e.season_id=? AND e.calendar_revision=? AND e.week_key=?";
const entry=r=>r?{tmidNumber:r.tmid_number,salaryRevision:r.revision,salaryHalfUnits:r.salary_half_units,salary:r.salary_half_units/2,effectiveAt:r.effective_at}:null;
export async function readWeeklySalarySnapshot(db,args,{afterTmid=0,limit=50}={}){
 if(!int(afterTmid,0)||!int(limit,1,100))fail("invalid_salary_snapshot_scope");
 const r=await header(db,args),v=view(args,r);
 if(!r)return {...v,entries:[],nextAfterTmid:null};
 const rows=(await db.prepare(entrySelect+" AND e.tmid_number>? ORDER BY e.tmid_number LIMIT ?").bind(...scope(args),afterTmid,limit+1).all()).results??[];
 const entries=rows.slice(0,limit).map(entry);
 return {...v,entries,nextAfterTmid:rows.length>limit?entries.at(-1).tmidNumber:null};
}
// For cap/competition callers: no current-salary fallback, no assumption that an absent player is free.
export async function readWeeklyPlayerSalary(db,args){
 if(!int(args.tmidNumber,1))fail("invalid_salary_snapshot_scope");
 const r=await header(db,args),v=view(args,r);
 const e=r?entry(await db.prepare(entrySelect+" AND e.tmid_number=?").bind(...scope(args),args.tmidNumber).first()):null;
 return {...v,tmidNumber:args.tmidNumber,playerStatus:!r?"snapshot_missing":e?"assigned":"unassigned",entry:e};
}
export async function recordWeeklySalarySnapshot(db,args,{now=clock()}={}){
 const params=scope(args),{leagueId,seasonId,calendarRevision,weekKey,actorTmidNumber,input}=args;
 if(!int(actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(input?.confirm!==true||!int(now,1)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_salary_snapshot_confirmation");
 const cutoff=easternSalaryCutoff(input.cutoffLocal),reason=input.reason.trim();
 const exact=r=>{
  if(r.cutoff_at!==cutoff||r.cutoff_local!==input.cutoffLocal||r.actor_tmid_number!==actorTmidNumber||r.reason!==reason)fail("salary_snapshot_conflict");
  return view(args,r);
 };
 const old=await header(db,args);if(old)return exact(old);
 // Avoid same-second salary assignment races. Future cutoffs cannot be captured.
 if(cutoff>=now)fail("invalid_salary_cutoff");
 const c=await db.prepare("SELECT config_json FROM season_calendar_revisions WHERE league_id=? AND season_id=? AND revision=?").bind(leagueId,seasonId,calendarRevision).first();
 const week=c?JSON.parse(c.config_json).weeks?.find(w=>w.key===weekKey):null;
 if(!week||!int(week.startsAt,1)||!int(week.endsAt,week.startsAt+1)||cutoff>week.startsAt)fail("salary_snapshot_conflict");
 try{
  await db.prepare("INSERT INTO weekly_salary_snapshots(league_id,season_id,calendar_revision,week_key,week_starts_at,week_ends_at,cutoff_at,cutoff_local,created_at,actor_tmid_number,reason,entry_count) SELECT ?,?,?,?,?,?,?,?,?,?,?,COUNT(DISTINCT tmid_number) FROM player_salary_history WHERE league_id=? AND season_id=? AND effective_at<=?").bind(...params,week.startsAt,week.endsAt,cutoff,input.cutoffLocal,now,actorTmidNumber,reason,leagueId,seasonId,cutoff).run();
 }catch(e){
  const concurrent=await header(db,args);if(concurrent)return exact(concurrent);
  if(/salary_snapshot_conflict|UNIQUE constraint failed/.test(String(e?.message??"")))fail("salary_snapshot_conflict");throw e;
 }
 const saved=await header(db,args);if(!saved)fail("salary_snapshot_conflict");
 return exact(saved);
}
