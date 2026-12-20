import {readRosterScrimEligibilityPreview} from "./roster-scrim-eligibility-preview.js";
import {readCompetitionOutcomePage,calculateStandings} from "./competition-standings.js";
import {readCompetitionStatisticsPage,calculateCompetitionStatistics} from "./competition-statistics.js";
import {readUsageLedger} from "./competition-usage.js";
import {readEligibility,eligibilityHour} from "./competition-eligibility.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
const fail=code=>{throw Error(code)};
const key=v=>typeof v==="string"&&/^[A-Za-z0-9._:-]{1,96}$/.test(v);
const MAX_BYTES=500000,MAX_EVENTS=200;
const json=v=>{const s=JSON.stringify(v);if(new TextEncoder().encode(s).length>MAX_BYTES)fail("projection_size_limit");return s;};
const clock=()=>Math.floor(Date.now()/1000);
const scopeArgs=s=>[s.leagueId,s.seasonId,s.division,s.stage];
const validate=s=>{if(!scopeArgs(s).every(key))fail("invalid_projection_scope");};
const version=async(db,leagueId)=>await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS generation,COALESCE((SELECT MAX(event_id) FROM league_competition_events WHERE league_id=?),0) AS watermark").bind(leagueId,leagueId).first();
// Future-effective roster/policy revisions can become active without a new write.
const effectiveGuard="NOT EXISTS(SELECT 1 FROM season_competition_policies p WHERE p.league_id=competition_projection_jobs.league_id AND p.season_id=competition_projection_jobs.season_id AND p.effective_at>competition_projection_jobs.as_of AND p.effective_at<=unixepoch()) AND NOT EXISTS(SELECT 1 FROM season_division_rosters r WHERE r.league_id=competition_projection_jobs.league_id AND r.season_id=competition_projection_jobs.season_id AND r.effective_at>competition_projection_jobs.as_of AND r.effective_at<=unixepoch())";
const currentGuard="generation=COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=competition_projection_jobs.league_id),0) AND through_event_id=COALESCE((SELECT MAX(event_id) FROM league_competition_events WHERE league_id=competition_projection_jobs.league_id),0) AND "+effectiveGuard;
const jobById=(db,leagueId,id)=>db.prepare("SELECT * FROM competition_projection_jobs WHERE league_id=? AND job_id=?").bind(leagueId,id).first();
const current=(j,v)=>j.generation===v.generation&&j.through_event_id===v.watermark;
async function currentProjection(db,j,v){
 if(!current(j,v))return false;
 return !!await db.prepare("SELECT 1 AS ok FROM competition_projection_jobs WHERE job_id=? AND "+effectiveGuard).bind(j.job_id).first();
}
async function stale(db,j){await db.prepare("UPDATE competition_projection_jobs SET status='stale',completed_at=?,failure_code='projection_inputs_changed' WHERE job_id=? AND league_id=? AND status='building'").bind(clock(),j.job_id,j.league_id).run();}
export async function startCompetitionRebuild(db,s,{now=clock()}={}){
 validate(s);const v=await version(db,s.leagueId);
 const p=await getSeasonCompetitionPolicy(db,s.leagueId,s.seasonId,now);
 if(!p?.policy?.divisions?.includes(s.division))fail("projection_scope_unconfigured");
 const old=await db.prepare("SELECT * FROM competition_projection_jobs WHERE league_id=? AND season_id=? AND division=? AND stage=? AND status='building'").bind(...scopeArgs(s)).first();
 if(old){if(await currentProjection(db,old,v))return old;await stale(db,old);}
 const id=crypto.randomUUID();
 await db.prepare("INSERT OR IGNORE INTO competition_projection_jobs(job_id,league_id,season_id,division,stage,generation,through_event_id,as_of,status,created_at) SELECT ?,?,?,?,?,?,?,?,'building',? WHERE COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0)=? AND COALESCE((SELECT MAX(event_id) FROM league_competition_events WHERE league_id=?),0)=?").bind(id,...scopeArgs(s),v.generation,v.watermark,now,now,s.leagueId,v.generation,s.leagueId,v.watermark).run();
 const job=await db.prepare("SELECT * FROM competition_projection_jobs WHERE league_id=? AND season_id=? AND division=? AND stage=? AND status='building'").bind(...scopeArgs(s)).first();
 if(!job)fail("projection_inputs_changed");return job;
}
const within=(d,j)=>(d.scope.seasonId==null||d.scope.seasonId===j.season_id)&&(d.scope.fixtureDivision==null||d.scope.fixtureDivision===j.division)&&(d.scope.stage==null||d.scope.stage===j.stage);
export async function advanceCompetitionRebuild(db,bucket,{leagueId,jobId}){
 if(!key(leagueId)||!key(jobId))fail("invalid_projection_job");
 const j=await jobById(db,leagueId,jobId);if(!j)fail("projection_job_not_found");
 if(j.status!=="building")return j;
 if(!await currentProjection(db,j,await version(db,leagueId))){await stale(db,j);return jobById(db,leagueId,jobId);}
 if(!j.scan_complete){
  const args={leagueId,afterEventId:j.cursor,throughEventId:j.through_event_id,limit:4,seasonId:j.season_id,division:j.division,stage:j.stage};
  const a=await readCompetitionOutcomePage(db,bucket,args),b=await readCompetitionStatisticsPage(db,bucket,args);
  if(JSON.stringify(a.events)!==JSON.stringify(b.events)||a.nextAfterEventId!==b.nextAfterEventId||a.hasMore!==b.hasMore)fail("projection_page_mismatch");
  const token=crypto.randomUUID(),done=a.hasMore?0:1,next=a.nextAfterEventId;
  const inputs=a.events.map((d,i)=>({d,outcome:a.outcomes[i],stats:b.statistics[i]})).filter(x=>within(x.d,j));
  const count=await db.prepare("SELECT count(*) AS n FROM competition_projection_inputs WHERE job_id=?").bind(jobId).first();
  if(Number(count.n)+inputs.length>MAX_EVENTS){await db.prepare("UPDATE competition_projection_jobs SET status='failed',failure_code='projection_event_limit',completed_at=? WHERE job_id=? AND status='building' AND cursor=?").bind(clock(),jobId,j.cursor).run();return jobById(db,leagueId,jobId);}
  const statements=[db.prepare("UPDATE competition_projection_jobs SET cursor=?,page_token=?,scan_complete=? WHERE job_id=? AND league_id=? AND status='building' AND scan_complete=0 AND cursor=? AND "+currentGuard).bind(next,token,done,jobId,leagueId,j.cursor)];
  for(const x of inputs)statements.push(db.prepare("INSERT INTO competition_projection_inputs(job_id,event_id,outcome_json,statistics_json) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM competition_projection_jobs WHERE job_id=? AND page_token=? AND status='building')").bind(jobId,x.d.eventId,json(x.outcome),json(x.stats),jobId,token));
  const result=await db.batch(statements);
  if(Number(result[0]?.meta?.changes??0)!==1){if(!await currentProjection(db,j,await version(db,leagueId)))await stale(db,j);}
  return jobById(db,leagueId,jobId);
 }
 const s={leagueId,seasonId:j.season_id,division:j.division,stage:j.stage},rows=(await db.prepare("SELECT outcome_json,statistics_json FROM competition_projection_inputs WHERE job_id=? ORDER BY event_id LIMIT 201").bind(jobId).all()).results??[];
 if(rows.length>MAX_EVENTS)fail("projection_event_limit");
 const p=await getSeasonCompetitionPolicy(db,leagueId,j.season_id,j.as_of),r=await getSeasonDivisionRoster(db,leagueId,j.season_id,j.as_of);
 const fixtures=(await db.prepare("SELECT home_team_key,away_team_key FROM matches WHERE league_id=? AND season_id=? AND division=? AND stage=? AND status<>'cancelled' LIMIT 501").bind(...scopeArgs(s)).all()).results??[];
 const teams=[...new Set([...fixtures.flatMap(m=>[m.home_team_key,m.away_team_key]),...(r?.roster.groups??[]).filter(g=>g.division===j.division).map(g=>g.franchiseKey)])].sort();
 const complete=fixtures.length<=500&&!!p&&r?.policyRevision===p.revision&&teams.length>0;
 const results={
 standings:calculateStandings({...s,teams,outcomes:rows.map(x=>JSON.parse(x.outcome_json)),rankingPolicy:p?.policy.standings??null,coverageComplete:complete}),
 statistics:calculateCompetitionStatistics({...s,inputs:rows.map(x=>JSON.parse(x.statistics_json)),coverageComplete:true}),
 usage:await readUsageLedger(db,{...s,asOf:j.as_of}),
 eligibility:await readEligibility(db,{leagueId,seasonId:j.season_id,division:j.division,asOf:j.as_of})
 };
 const token=crypto.randomUUID();
 const statements=[db.prepare("UPDATE competition_projection_jobs SET status='ready',page_token=?,completed_at=? WHERE job_id=? AND league_id=? AND status='building' AND scan_complete=1 AND "+currentGuard).bind(token,clock(),jobId,leagueId)];
 for(const [kind,value] of Object.entries(results))statements.push(db.prepare("INSERT INTO competition_projection_results(job_id,kind,result_json) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM competition_projection_jobs WHERE job_id=? AND page_token=? AND status='ready')").bind(jobId,kind,json(value),jobId,token));
 const written=await db.batch(statements);
 if(Number(written[0]?.meta?.changes??0)!==1&&!await currentProjection(db,j,await version(db,leagueId)))await stale(db,j);
 return jobById(db,leagueId,jobId);
}
export async function readCompetitionProjection(db,s){
 validate(s);const v=await version(db,s.leagueId);
 const j=await db.prepare("SELECT * FROM competition_projection_jobs WHERE league_id=? AND season_id=? AND division=? AND stage=? ORDER BY created_at DESC,rowid DESC LIMIT 1").bind(...scopeArgs(s)).first();
 if(!j)return {status:"missing",data:null};
 if(!await currentProjection(db,j,v))return {status:"stale",jobId:j.job_id,data:null};
 if(j.status!=="ready")return {status:j.status,jobId:j.job_id,cursor:j.cursor,throughEventId:j.through_event_id,scanComplete:!!j.scan_complete,failureCode:j.failure_code,data:null};
 const rows=(await db.prepare("SELECT kind,result_json FROM competition_projection_results WHERE job_id=?").bind(j.job_id).all()).results??[];
 if(rows.length!==4||!await currentProjection(db,j,await version(db,s.leagueId)))return {status:"stale",jobId:j.job_id,data:null};
 return {status:"ready",jobId:j.job_id,asOf:j.as_of,throughEventId:j.through_event_id,generation:j.generation,data:Object.fromEntries(rows.map(r=>[r.kind,JSON.parse(r.result_json)]))};
}
// Eligibility refresh is display-only; verification always reads effective history.
export async function refreshHourlyEligibility(db,leagueId,{now=clock()}={}){
 if(!db)return {refreshed:0};
 const hour=eligibilityHour(now),season=await db.prepare("SELECT season_id FROM seasons WHERE league_id=? AND status='active' LIMIT 1").bind(leagueId).first();
 if(!season)return {refreshed:0};
 const v=await version(db,leagueId),p=await getSeasonCompetitionPolicy(db,leagueId,season.season_id,hour);
 let refreshed=0;
 for(const division of p?.policy.divisions??[]){
  const old=await db.prepare("SELECT evaluated_hour,generation FROM competition_eligibility_cache WHERE league_id=? AND season_id=? AND division=?").bind(leagueId,season.season_id,division).first();
  if(old?.evaluated_hour===hour&&old.generation===v.generation)continue;
  const official=await readEligibility(db,{leagueId,seasonId:season.season_id,division,asOf:hour});
  const candidate=p.policy.scrimEligibilityPreview?.divisions?.[division]?await readRosterScrimEligibilityPreview(db,{leagueId,seasonId:season.season_id,division,asOf:hour}):null;
  const value={...official,...(candidate?{scrimEligibilityPreview:candidate}:{})};
  const write=await db.prepare("INSERT INTO competition_eligibility_cache(league_id,season_id,division,evaluated_hour,generation,result_json) SELECT ?,?,?,?,?,? WHERE COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0)=? ON CONFLICT(league_id,season_id,division) DO UPDATE SET evaluated_hour=excluded.evaluated_hour,generation=excluded.generation,result_json=excluded.result_json WHERE excluded.evaluated_hour>=competition_eligibility_cache.evaluated_hour AND excluded.generation>=competition_eligibility_cache.generation").bind(leagueId,season.season_id,division,hour,v.generation,json(value),leagueId,v.generation).run();
  refreshed+=Number(write.meta?.changes??0);
 }
 return {refreshed};
}
export async function readHourlyEligibility(db,{leagueId,seasonId,division,now=clock()}){
 const hour=eligibilityHour(now),v=await version(db,leagueId);
 const row=await db.prepare("SELECT * FROM competition_eligibility_cache WHERE league_id=? AND season_id=? AND division=?").bind(leagueId,seasonId,division).first();
 if(!row||row.generation!==v.generation||row.evaluated_hour!==hour)return {status:"stale",data:null};
 return {status:"ready",asOf:hour,data:JSON.parse(row.result_json)};
}
