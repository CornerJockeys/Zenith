const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const finite=x=>x===null||integer(x);
const flag=x=>x===null||x===0||x===1;
const fail=x=>{throw Error(x)};
const MAX_MATCH=5000,MAX_SCRIM=2000,MAX_BYTES=2000000;
const stages=['regular','playoffs','event'];
const actor=(db,leagueId,discordId)=>db.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND discord_user_id=? AND membership_status='active'").bind(leagueId,discordId).all().then(r=>{
 const rows=r.results??[];if(rows.length!==1||!pos(rows[0].tmid_number))fail('personal_export_access_required');return rows[0].tmid_number;
});
const visible=(db,a)=>db.prepare("SELECT status FROM seasons WHERE league_id=? AND season_id=? AND status IN('registration','active','closed','archived')").bind(a.leagueId,a.seasonId).first();
const same=(a,b)=>b?.status==='ready'&&a.jobId===b.jobId&&a.asOf===b.asOf&&a.generation===b.generation&&a.throughEventId===b.throughEventId;
const sameScope=(r,a)=>r?.leagueId===a.leagueId&&r.seasonId===a.seasonId&&r.division===a.division&&r.stage===a.stage;
const safeText=x=>typeof x==='string'&&x.length>0&&x.length<=256;
const boolean=x=>x===null?null:x===1;
const bounded=v=>{if(new TextEncoder().encode(JSON.stringify(v)).length>MAX_BYTES)fail('personal_export_too_large');return v;};
async function matchRows(db,a,{projection,policy,now}){
 const p=await policy(db,a.leagueId,a.seasonId,now);
 if(!p?.policy?.divisions?.includes(a.division))fail('personal_export_scope_unavailable');
 const snap=await projection(db,a);
 if(snap.status!=='ready')fail('personal_export_source_unavailable');
 const stats=snap.data?.statistics;
 if(!sameScope(stats,a)||stats.schema!=='zenith.competition-statistics.v1'||!key(snap.jobId)||!pos(snap.asOf)||!integer(snap.throughEventId)||!integer(snap.generation))fail('personal_export_source_unavailable');
 // Filter to the actor in SQL before returning any rows to the Worker.
 // Duplicate publications and corrections follow the same projection rules as Stats.
 const rows=(await db.prepare(`SELECT e.event_id,e.match_id,e.round_key,e.scheduled_start_at,
 json_extract(i.statistics_json,'$.status') AS source_status,
 CASE WHEN json_extract(i.statistics_json,'$.schema')='zenith.competition-statistics-input.v1'
 AND json_extract(i.statistics_json,'$.leagueId')=e.league_id
 AND json_extract(i.statistics_json,'$.seasonId')=e.season_id
 AND json_extract(i.statistics_json,'$.division')=e.fixture_division
 AND json_extract(i.statistics_json,'$.stage')=e.stage
 AND json_extract(i.statistics_json,'$.eventId')=e.event_id
 AND json_extract(i.statistics_json,'$.matchId')=e.match_id
 AND json_extract(i.statistics_json,'$.sourceId')=e.source_id
 AND json_extract(i.statistics_json,'$.sourceKind')='publication'
 AND COALESCE(json_type(r.value,'$.reportedFinished'),'null') IN('true','false','null')
 AND COALESCE(json_type(r.value,'$.reportedDnf'),'null') IN('true','false','null')
 AND json_extract(i.statistics_json,'$.homeTeamKey')=e.home_team_key
 AND json_extract(i.statistics_json,'$.awayTeamKey')=e.away_team_key
 AND json_extract(r.value,'$.franchiseKey') IN(e.home_team_key,e.away_team_key) THEN 1 ELSE 0 END AS valid,
 json_extract(r.value,'$.franchiseKey') AS team_key,json_extract(r.value,'$.mapIndex') AS map_index,
 json_extract(r.value,'$.mapUid') AS map_uid,json_extract(r.value,'$.roundIndex') AS round_index,
 json_extract(r.value,'$.reportedFinished') AS finished,json_extract(r.value,'$.reportedDnf') AS dnf,
 json_extract(r.value,'$.reportedPoints') AS points,json_extract(r.value,'$.reportedRespawns') AS respawns
 FROM competition_projection_inputs i JOIN league_competition_events e ON e.event_id=i.event_id
 JOIN json_each(i.statistics_json,'$.rows') r
 WHERE i.job_id=? AND e.league_id=? AND e.season_id=? AND e.fixture_division=? AND e.stage=? AND e.scope_origin='at_source'
 AND e.source_kind='publication' AND e.event_id<=? AND json_extract(r.value,'$.tmidNumber')=?
 AND NOT EXISTS(SELECT 1 FROM competition_projection_inputs j JOIN league_competition_events other ON other.event_id=j.event_id WHERE j.job_id=i.job_id AND other.match_id=e.match_id AND j.event_id<>i.event_id)
 ORDER BY e.event_id,json_extract(r.value,'$.mapIndex'),json_extract(r.value,'$.roundIndex') LIMIT ?`).bind(snap.jobId,a.leagueId,a.seasonId,a.division,a.stage,snap.throughEventId,a.tmidNumber,MAX_MATCH+1).all()).results??[];
 if(rows.length>MAX_MATCH)fail('personal_export_too_large');
 const ids=new Set(),history=[];
 for(const r of rows){
  const id=JSON.stringify([r.match_id,r.map_index,r.round_index]);
  if(r.valid!==1||!['reported','partial'].includes(r.source_status)||!pos(r.event_id)||!key(r.match_id)||!key(r.round_key)||!key(r.team_key)||!safeText(r.map_uid)||!integer(r.map_index)||!integer(r.round_index)||!flag(r.finished)||!flag(r.dnf)||!finite(r.points)||!finite(r.respawns)||!(r.scheduled_start_at===null||pos(r.scheduled_start_at))||ids.has(id))fail('personal_export_source_unavailable');
  ids.add(id);history.push({matchId:r.match_id,roundKey:r.round_key,scheduledStartAt:r.scheduled_start_at,teamKey:r.team_key,mapIndex:r.map_index,mapUid:r.map_uid,roundIndex:r.round_index,sourceStatus:r.source_status,reportedFinished:boolean(r.finished),reportedDnf:boolean(r.dnf),reportedPoints:r.points,reportedRespawns:r.respawns});
 }
 if(!same(snap,await projection(db,a))||p.revision!==(await policy(db,a.leagueId,a.seasonId,now))?.revision)fail('personal_export_source_changed');
 return {asOf:snap.asOf,coverage:{scope:'published_match_projection',sourceCoverageComplete:stats.sourceCoverageComplete===true,seasonCoverageComplete:false,validatedPerformance:false},rows:history};
}
async function scrimRows(db,a,now){
 // A single SQL snapshot covers both cache readiness and the player's own rows.
 const result=(await db.prepare(`WITH scoped AS (
 SELECT s.scrim_id,s.queue_key,s.closed_at,c.players_json FROM current_scrim_statistics_sources s
 LEFT JOIN scrim_statistics_cache c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id AND c.result_sha256=s.result_sha256 AND c.evidence_revision=s.evidence_revision AND c.review_revision=s.review_revision
 WHERE s.league_id=? AND s.season_id=? AND s.policy=? AND s.closed_at<=?
 ), coverage AS (SELECT count(*) AS reviewed,count(players_json) AS cached FROM scoped),
 personal AS (
 SELECT s.scrim_id,s.queue_key,s.closed_at,json_extract(r.value,'$.points') AS points,
 json_extract(r.value,'$.finishes') AS finishes,json_extract(r.value,'$.dnfs') AS dnfs,json_extract(r.value,'$.maps') AS maps,json_extract(r.value,'$.outcome') AS outcome
 FROM scoped s JOIN json_each(s.players_json) r WHERE json_extract(r.value,'$.tmidNumber')=?
 ORDER BY s.closed_at,s.scrim_id LIMIT ?
 ) SELECT coverage.*,personal.* FROM coverage LEFT JOIN personal ON 1=1 ORDER BY personal.closed_at,personal.scrim_id`).bind(a.leagueId,a.seasonId,a.policy,now,a.tmidNumber,MAX_SCRIM+1).all()).results??[];
 const reviewed=result[0]?.reviewed,cached=result[0]?.cached;
 if(!integer(reviewed)||!integer(cached)||reviewed!==cached)fail('personal_export_source_unavailable');
 const history=[],ids=new Set();
 for(const r of result){
  if(r.scrim_id===null)continue;
  if(!key(r.scrim_id)||!key(r.queue_key)||!pos(r.closed_at)||![r.points,r.finishes,r.dnfs,r.maps].every(integer)||!['win','loss','draw'].includes(r.outcome)||ids.has(r.scrim_id))fail('personal_export_source_unavailable');
  ids.add(r.scrim_id);history.push({scrimId:r.scrim_id,queueKey:r.queue_key,closedAt:r.closed_at,reportedPoints:r.points,finishes:r.finishes,dnfs:r.dnfs,maps:r.maps,outcome:r.outcome});
 }
 if(history.length>MAX_SCRIM)fail('personal_export_too_large');
 return {asOf:now,coverage:{scope:'reviewed_scrim_cache_only',sourceCoverageComplete:true,seasonCoverageComplete:false,validatedPerformance:false,competitiveCreditAllowed:false,reviewedSessions:reviewed},rows:history};
}
export async function readPersonalStatisticsExport(db,a,{projection,policy,catalog,now=Math.floor(Date.now()/1000)}={}){
 if(!key(a.leagueId)||!/^\d{17,20}$/.test(a.actorDiscordId??'')||!pos(now))fail('invalid_personal_export_scope');
 const tmidNumber=await actor(db,a.leagueId,a.actorDiscordId);
 if(a.kind==='catalog'){
  if(a.seasonId!==null&&!key(a.seasonId))fail('invalid_personal_export_scope');
  catalog??=(await import('./league-statistics.js')).readStatisticsCatalog;
  const c=await catalog(db,a.leagueId,a.seasonId,policy?{policy}:{});
  if(tmidNumber!==await actor(db,a.leagueId,a.actorDiscordId))fail('personal_export_access_required');
  return {...c,tmidNumber};
 }
 if(!key(a.seasonId)||!['match','scrim'].includes(a.kind)||a.kind==='match'&&(!key(a.division)||!stages.includes(a.stage))||a.kind==='scrim'&&!['competitive','casual'].includes(a.policy))fail('invalid_personal_export_scope');
 const season=await visible(db,a);if(!season)fail('personal_export_scope_unavailable');
 const scoped={...a,tmidNumber};
 if(a.kind==='match'){
  projection??=(await import('./competition-projections.js')).readCompetitionProjection;
  policy??=(await import('./season-competition-policy.js')).getSeasonCompetitionPolicy;
 }
 const data=a.kind==='match'?await matchRows(db,scoped,{projection,policy,now}):await scrimRows(db,scoped,now);
 if(tmidNumber!==await actor(db,a.leagueId,a.actorDiscordId)||season.status!==(await visible(db,a))?.status)fail('personal_export_source_changed');
 return bounded({schema:'zenith.personal-statistics-export.v1',tmidNumber,seasonId:a.seasonId,kind:a.kind,
 ...(a.kind==='match'?{division:a.division,stage:a.stage}:{policy:a.policy}),...data});
}
export async function handlePersonalStatisticsExport(db,url,leagueId,actorDiscordId){
 const resp=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 const kind=url.searchParams.get('kind');
 const allowed=kind==='catalog'?['kind','seasonId']:kind==='match'?['kind','seasonId','division','stage']:kind==='scrim'?['kind','seasonId','policy']:[];
 if(!allowed.length||[...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return resp({error:'invalid_personal_export_scope'},400);
 try{return resp(await readPersonalStatisticsExport(db,{leagueId,actorDiscordId,kind,seasonId:url.searchParams.get('seasonId'),division:url.searchParams.get('division'),stage:url.searchParams.get('stage'),policy:url.searchParams.get('policy')}));}
 catch(e){
  const map={invalid_personal_export_scope:400,invalid_statistics_scope:400,personal_export_access_required:403,personal_export_scope_unavailable:404,statistics_scope_unavailable:404,personal_export_source_unavailable:409,personal_export_source_changed:409,personal_export_too_large:413};
  return Object.hasOwn(map,e.message)?resp({error:e.message},map[e.message]):resp({error:'personal_export_unavailable'},503);
 }
}
