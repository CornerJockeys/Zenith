import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {startCompetitionRebuild,advanceCompetitionRebuild} from "./competition-projections.js";
import {materializeScrimStatistics} from "./scrim-statistics-refresh.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
const stages=["regular","playoffs","event"];
const clock=()=>Math.floor(Date.now()/1000);
const asKey=s=>JSON.stringify([s.seasonId,s.division,s.stage]);
const current=(j,v,s)=>j&&j.generation===v.generation&&j.through_event_id===v.watermark&&j.as_of>=s.effectiveAt;
const retryDue=(r,version,now)=>!r||r.source_version!==version||r.retry_after<=now;
const delay=attempt=>Math.min(86400,1800*2**Math.min(5,attempt-1));
// Per source version, exponential retry. New evidence bypasses old cooldowns;
// successful sources do not incur periodic writes.
async function recordFailure(db,leagueId,kind,sourceKey,version,now){
 await db.prepare(`INSERT INTO statistics_refresh_retries(league_id,kind,source_key,source_version,attempts,retry_after)
 VALUES(?,?,?,?,1,?) ON CONFLICT(league_id,kind,source_key) DO UPDATE SET
 attempts=CASE WHEN source_version=excluded.source_version THEN attempts+1 ELSE 1 END,
 retry_after=CASE WHEN source_version=excluded.source_version THEN ?+MIN(86400,1800*(1 << MIN(5,attempts))) ELSE excluded.retry_after END,
 source_version=excluded.source_version
 WHERE source_version<>excluded.source_version OR retry_after<=?`).bind(leagueId,kind,sourceKey,version,now+delay(1),now,now).run();
}
async function clearFailure(db,leagueId,kind,sourceKey,version){
 await db.prepare("DELETE FROM statistics_refresh_retries WHERE league_id=? AND kind=? AND source_key=? AND source_version=?").bind(leagueId,kind,sourceKey,version).run();
}
// Rotate across the bounded list without a cursor write every cron invocation.
// Offset accounts for skipping the hourly tick already used for eligibility.
export function selectProjectionWork(scopes,jobs,retries,v,now){
 const offset=Math.floor(now/300)-Math.floor(now/3600);
 for(let i=0;i<scopes.length;i++){
  const scope=scopes[(offset+i)%scopes.length],scopeKey=asKey(scope),job=jobs.get(scopeKey),retry=retries.get(scopeKey);
  if(current(job,v,scope)&&["ready","failed"].includes(job.status))continue;
  const version=JSON.stringify([v.generation,v.watermark,scope.effectiveAt]);
  if(!retryDue(retry,version,now))continue;
  return {scope,scopeKey,version,job:current(job,v,scope)&&job.status==="building"?job:null,retry};
 }
 return null;
}
async function loadScopes(db,leagueId,now,policy,roster){
 const seasons=(await db.prepare("SELECT season_id FROM seasons WHERE league_id=? AND status IN('registration','active') ORDER BY season_id LIMIT 9").bind(leagueId).all()).results??[];
 if(seasons.length>8)throw Error("statistics_refresh_season_limit");
 const scopes=[];
 for(const season of seasons){
  if(!key(season.season_id))throw Error("statistics_refresh_scope_invalid");
  const p=await policy(db,leagueId,season.season_id,now);
  if(!p)continue;
  const r=await roster(db,leagueId,season.season_id,now);
  if(!Array.isArray(p.policy?.divisions)||p.policy.divisions.length>8||p.policy.divisions.some(d=>!key(d)))throw Error("statistics_refresh_scope_invalid");
  for(const division of [...p.policy.divisions].sort())for(const stage of stages)scopes.push({leagueId,seasonId:season.season_id,division,stage,effectiveAt:Math.max(p.effectiveAt??0,r?.effectiveAt??0)});
 }
 return scopes;
}
export async function refreshOneProjection(db,bucket,leagueId,{now=clock(),policy=getSeasonCompetitionPolicy,roster=getSeasonDivisionRoster,start=startCompetitionRebuild,advance=advanceCompetitionRebuild}={}){
 const scopes=await loadScopes(db,leagueId,now,policy,roster);if(!scopes.length)return {status:"idle"};
 const v=await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS generation,COALESCE((SELECT MAX(event_id) FROM league_competition_events WHERE league_id=?),0) AS watermark").bind(leagueId,leagueId).first();
 // Read metadata only, not all historical result payloads. The latest job is
 // selected using the same order as readCompetitionProjection.
 const jobs=(await db.prepare(`WITH scopes AS (SELECT value AS scope FROM json_each(?))
 SELECT j.* FROM scopes x JOIN competition_projection_jobs j ON j.job_id=(
 SELECT q.job_id FROM competition_projection_jobs q WHERE q.league_id=? AND q.season_id=json_extract(x.scope,'$[0]') AND q.division=json_extract(x.scope,'$[1]') AND q.stage=json_extract(x.scope,'$[2]')
 ORDER BY q.created_at DESC,q.rowid DESC LIMIT 1)`).bind(JSON.stringify(scopes.map(s=>[s.seasonId,s.division,s.stage])),leagueId).all()).results??[];
 const retries=(await db.prepare("SELECT source_key,source_version,retry_after FROM statistics_refresh_retries WHERE league_id=? AND kind='projection' AND source_key IN(SELECT value FROM json_each(?))").bind(leagueId,JSON.stringify(scopes.map(asKey))).all()).results??[];
 const item=selectProjectionWork(scopes,new Map(jobs.map(j=>[JSON.stringify([j.season_id,j.division,j.stage]),j])),new Map(retries.map(r=>[r.source_key,r])),v,now);
 if(!item)return {status:"idle"};
 try{
  const job=item.job??await start(db,item.scope,{now});
  const next=await advance(db,bucket,{leagueId,jobId:job.job_id});
  if(item.retry)await clearFailure(db,leagueId,"projection",item.scopeKey,item.retry.source_version);
  return {status:next.status,jobId:job.job_id};
 }catch{
  await recordFailure(db,leagueId,"projection",item.scopeKey,item.version,now);
  return {status:"retry_deferred"};
 }
}
export async function refreshOneScrim(db,bucket,leagueId,{now=clock(),materialize=materializeScrimStatistics}={}){
 const s=await db.prepare(`SELECT s.scrim_id,s.result_sha256,r.source_version AS retry_version
 FROM current_scrim_statistics_sources s
 LEFT JOIN statistics_refresh_retries r ON r.league_id=s.league_id AND r.kind='scrim' AND r.source_key=s.scrim_id
 WHERE s.league_id=? AND NOT EXISTS(SELECT 1 FROM scrim_statistics_cache c WHERE c.league_id=s.league_id AND c.scrim_id=s.scrim_id AND c.result_sha256=s.result_sha256 AND c.evidence_revision=s.evidence_revision AND c.review_revision=s.review_revision)
 AND (r.source_version IS NULL OR r.source_version<>s.result_sha256 OR r.retry_after<=?)
 ORDER BY s.closed_at,s.scrim_id LIMIT 1`).bind(leagueId,now).first();
 if(!s)return {status:"idle"};
 try{
  const result=await materialize(db,bucket,{leagueId,scrimId:s.scrim_id});
  if(s.retry_version)await clearFailure(db,leagueId,"scrim",s.scrim_id,s.retry_version);
  return result;
 }catch{
  await recordFailure(db,leagueId,"scrim",s.scrim_id,s.result_sha256,now);
  return {status:"retry_deferred"};
 }
}
// No automatic work in testing or without the explicit operator switch.
// Do not compete with the existing hourly recording/eligibility jobs.
export async function runStatisticsRefresh(env,leagueId,{now=clock(),projection=refreshOneProjection,scrim=refreshOneScrim}={}){
 if(String(env?.ZENITH_STATISTICS_REFRESH_ENABLED)!=="true"||env.ZENITH_COMPETITION_ENVIRONMENT!=="production"||!env.OPS_CONTROL_DB||!env.RECORDINGS_BUCKET)return {status:"disabled"};
 if(Math.floor(now/60)%60===0)return {status:"hourly_reserved"};
 const out={status:"ran",projection:null,scrim:null};
 try{out.projection=await projection(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,leagueId,{now});}catch{out.projection={status:"unavailable"};console.warn("statistics_projection_refresh_unavailable");}
 try{out.scrim=await scrim(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,leagueId,{now});}catch{out.scrim={status:"unavailable"};console.warn("scrim_statistics_backfill_unavailable");}
 return out;
}
