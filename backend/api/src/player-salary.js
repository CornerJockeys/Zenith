// Published salary and private Elo are deliberately independent ledgers.
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
function scope({leagueId,seasonId,tmidNumber}){
 if(!key(leagueId)||!key(seasonId)||!int(tmidNumber,1))fail("invalid_salary_scope");
}
function row(r){
 return r?{revision:r.revision,effectiveAt:r.effective_at,recordedAt:r.recorded_at,salaryHalfUnits:r.salary_half_units,salary:r.salary_half_units/2,actorTmidNumber:r.actor_tmid_number,reason:r.reason}:null;
}
export function salaryToHalfUnits(salary){
 if(typeof salary!=="number"||!int(salary*2,0))fail("invalid_salary_value");
 return salary*2;
}
// Optional offline planning model only. No production conversion adopted,
// no connection to the private Elo ledger, no automatic salary write.
// The divisor is explicit; 50 is a possible planning example, not a default.
export function estimateSalaryFromRating(rating,{ratingPerHalfUnit}={}){
 if(!int(rating,0,1000000000)||!int(ratingPerHalfUnit,1,1000000000))fail("invalid_salary_estimate");
 const salaryHalfUnits=Math.floor(rating/ratingPerHalfUnit);
 return {schema:"zenith.salary-estimate.v1",salaryHalfUnits,salary:salaryHalfUnits/2,automaticAssignmentAllowed:false};
}
export async function readPlayerSalary(db,args,{asOf=clock()}={}){
 scope(args);if(!int(asOf,1))fail("invalid_salary_scope");
 const {leagueId,seasonId,tmidNumber}=args;
 const entry=row(await db.prepare("SELECT * FROM player_salary_history WHERE league_id=? AND season_id=? AND tmid_number=? AND effective_at<=? ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId,tmidNumber,asOf).first());
 return {schema:"zenith.player-salary.v1",leagueId,seasonId,tmidNumber,asOf,status:entry?"assigned":"unassigned",entry};
}
export async function readPlayerSalaryHistory(db,args,{beforeRevision=null,limit=50}={}){
 scope(args);if(beforeRevision!==null&&!int(beforeRevision,1)||!int(limit,1,100))fail("invalid_salary_scope");
 const {leagueId,seasonId,tmidNumber}=args;
 const rows=(await db.prepare("SELECT * FROM player_salary_history WHERE league_id=? AND season_id=? AND tmid_number=?"+(beforeRevision===null?"":" AND revision<?")+" ORDER BY revision DESC LIMIT ?").bind(leagueId,seasonId,tmidNumber,...(beforeRevision===null?[]:[beforeRevision]),limit+1).all()).results??[];
 const entries=rows.slice(0,limit).map(row);
 return {schema:"zenith.player-salary-history.v1",leagueId,seasonId,tmidNumber,entries,nextBeforeRevision:rows.length>limit?entries.at(-1).revision:null};
}
export async function recordPlayerSalary(db,args,{now=clock()}={}){
 scope(args);
 const {leagueId,seasonId,tmidNumber,actorTmidNumber,input}=args;
 if(!int(actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(input?.confirm!==true||!int(now,1)||!int(input.expectedRevision,0)||input.expectedRevision===Number.MAX_SAFE_INTEGER||!int(input.effectiveAt,1)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_salary_confirmation");
 const units=salaryToHalfUnits(input.salary),reason=input.reason.trim(),revision=input.expectedRevision+1;
 const lookup=()=>db.prepare("SELECT * FROM player_salary_history WHERE league_id=? AND season_id=? AND tmid_number=? AND revision=?").bind(leagueId,seasonId,tmidNumber,revision).first();
 const exact=r=>{
  if(r.actor_tmid_number!==actorTmidNumber||r.effective_at!==input.effectiveAt||r.salary_half_units!==units||r.reason!==reason)fail("salary_revision_conflict");
  return row(r);
 };
 const existing=await lookup();if(existing)return exact(existing);
 if(input.effectiveAt<now)fail("invalid_salary_confirmation");
 const latest=await db.prepare("SELECT revision,effective_at FROM player_salary_history WHERE league_id=? AND season_id=? AND tmid_number=? ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId,tmidNumber).first();
 if(input.expectedRevision!==(latest?.revision??0)||input.effectiveAt<=(latest?.effective_at??0))fail("salary_revision_conflict");
 try{
 await db.prepare("INSERT INTO player_salary_history(league_id,season_id,tmid_number,revision,effective_at,salary_half_units,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,tmidNumber,revision,input.effectiveAt,units,actorTmidNumber,reason,now).run();
 }catch(e){
 const concurrent=await lookup();if(concurrent)return exact(concurrent);
 if(/salary_revision_conflict|UNIQUE constraint failed/.test(String(e?.message??"")))fail("salary_revision_conflict");throw e;
 }
 return exact(await lookup());
}
// Safe player-facing projection: omit administrative reasons/actor and all
// Elo data. Missing salary remains unknown, never zero.
export async function readPublicSalary(db,args,options){
 const value=await readPlayerSalary(db,args,options);
 const e=value.entry;
 return {...value,entry:e?{revision:e.revision,effectiveAt:e.effectiveAt,salaryHalfUnits:e.salaryHalfUnits,salary:e.salary}:null};
}
