import {readFrozenWeeklyArchiveCapture,readWeeklyArchiveStatus} from './season-weekly-archive.js';
const clock=()=>Math.floor(Date.now()/1000),MAX_BYTES=1000000,LEASE=300;
const encode=new TextEncoder();
const hash=async body=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encode.encode(body))),b=>b.toString(16).padStart(2,'0')).join('');
const key=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(v);
const dateKey=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
const fail=x=>{throw Error(x)};
const allowed=env=>env?.ZENITH_COMPETITION_ENVIRONMENT==='production'&&!env.TEST_CONTROL_DB&&!env.TEST_RECORDINGS_BUCKET&&env.SEASON_WEEKLY_ARCHIVE_ENABLED==='true'&&env.SEASON_WEEKLY_ARCHIVE_PUBLICATION_ENABLED==='true'&&env.SEASON_ARCHIVE_DELIVERY_ENABLED==='true'&&!!env.OPS_CONTROL_DB&&!!env.RECORDINGS_BUCKET;
const args=a=>[a.leagueId,a.seasonId,a.dueDate];
const root=a=>['data','archives','weekly',a.leagueId,a.seasonId,a.dueDate].join('/');
const scopePath=s=>s.kind==='match'?'matches/'+s.division+'/'+s.stage:'scrims/reviewed';
const get=(db,a)=>db.prepare('SELECT * FROM season_weekly_archive_publications WHERE league_id=? AND season_id=? AND due_date=?').bind(...args(a)).first();
const changes=r=>Number(r.meta?.changes??r.changes??0);
const manifestBody=m=>JSON.stringify(m,null,2)+'\n';
const fileHash=async body=>{if(typeof body!=='string'||encode.encode(body).length>MAX_BYTES)fail('weekly_publication_file_size');return hash(body);};
function validateScopes(scopes){
 if(!Array.isArray(scopes)||!scopes.length||scopes.length>25||new Set(scopes.map(s=>s.scopeKey)).size!==scopes.length||scopes.some(s=>s.kind==='match'? !key(s.division)||!['regular','playoffs','event'].includes(s.stage)||s.scopeKey!=='match:'+s.division+':'+s.stage:s.kind!=='reviewed_scrim'||s.scopeKey!=='scrim:reviewed'))fail('weekly_publication_scope_invalid');
 return scopes;
}
function scopeManifest(a,s,info){
 const source=info.archive.manifest;
 return {schema:'zenith.weekly-statistics-scope.v1',...a,scopeKey:s.scopeKey,kind:s.kind,capturedAt:info.capturedAt,sourceCaptureSha256:info.sha256,
  status:'weekly_observation',seasonCoverageComplete:false,validatedPerformance:false,competitiveCreditAllowed:false,
  ...(s.kind==='match'?{division:s.division,stage:s.stage,quality:source.quality,projection:source.projection,sourceCoverageComplete:source.sourceCoverageComplete,conferenceCoverage:source.conferenceCoverage,conferenceCalendarRevision:source.conferenceCalendarRevision}:{sourceScope:source.scope,asOf:source.asOf,reviewedScrims:source.reviewedScrims,scoringVerified:false,divisionClassification:source.divisionClassification}),
  files:source.files.map(f=>({name:f.name,rows:f.rows,bytes:f.bytes,sha256:f.sha256}))};
}
async function rootManifest(a,period,scopes,rows){
 const entries=[];
 for(const s of scopes){
  const r=rows.find(r=>r.scope_key===s.scopeKey&&r.file_name==='manifest.json');
  if(!r)fail('weekly_publication_incomplete');
  const m=JSON.parse(r.manifest_json),body=manifestBody(m);
  if(m.schema!=='zenith.weekly-statistics-scope.v1'||m.scopeKey!==s.scopeKey||m.leagueId!==a.leagueId||m.seasonId!==a.seasonId||m.dueDate!==a.dueDate||await hash(body)!==r.sha256||encode.encode(body).length!==r.byte_length)fail('weekly_publication_receipt_conflict');
  entries.push({scopeKey:s.scopeKey,path:scopePath(s)+'/manifest.json',sha256:r.sha256,bytes:r.byte_length,capturedAt:m.capturedAt,sourceCaptureSha256:m.sourceCaptureSha256});
 }
 return {schema:'zenith.weekly-statistics-archive.v1',...a,status:'weekly_observation',schedule:JSON.parse(period.schedule_json),policyRevision:period.policy_revision,
  captureMode:'independently_timed_cumulative_sources',seasonCoverageComplete:false,validatedPerformance:false,competitiveCreditAllowed:false,seasonFinalized:false,
  earliestCaptureAt:Math.min(...entries.map(e=>e.capturedAt)),latestCaptureAt:Math.max(...entries.map(e=>e.capturedAt)),scopes:entries};
}
export async function readWeeklyPublicationStatus(db,a){
 if(![a?.leagueId,a?.seasonId].every(key)||!dateKey(a.dueDate))fail('invalid_weekly_archive_scope');
 const p=await get(db,a);
 if(!p)return {status:'not_started',filesVerified:0,scopesVerified:0};
 const row=await db.prepare("SELECT count(*) AS files,sum(file_name='manifest.json') AS scopes FROM season_weekly_archive_publication_files WHERE league_id=? AND season_id=? AND due_date=?").bind(...args(a)).first();
 return {status:p.status,filesVerified:Number(row?.files??0),scopesVerified:Number(row?.scopes??0),failures:p.failures,completedAt:p.completed_at};
}
// Manual requests do not upload inline or regenerate data. The signed
// interaction ID is the idempotency key, and the SQL trigger atomically
// records the staff action and creates/resumes the existing job.
export async function requestWeeklyArchivePublication(env,a,{now=clock(),configuration}={}){
 if(!allowed(env)||env.SEASON_ARCHIVE_COMMAND_ENABLED!=='true')fail('weekly_publication_disabled');
 if(![a?.leagueId,a?.seasonId].every(key)||!dateKey(a.dueDate)||!Number.isSafeInteger(a.actorTmidNumber)||a.actorTmidNumber<1||!Number.isSafeInteger(now)||now<1||
 typeof a.requestId!=='string'||!/^\d{5,32}$/.test(a.requestId)||a.confirm!==true)fail('invalid_weekly_archive_request');
 const db=env.OPS_CONTROL_DB;
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins a JOIN player_records p ON p.league_id=a.league_id AND p.tmid_number=a.tmid_number WHERE a.league_id=? AND a.tmid_number=? AND a.status='active' AND p.membership_status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail('league_admin_required');
 const captured=await readWeeklyArchiveStatus(db,a);
 if(captured.status!=='captured_draft')fail('weekly_publication_incomplete');
 configuration??=(await import('./season-archive-delivery.js')).seasonArchiveRepositoryConfiguration;
 const config=configuration(env),destination=config.owner+'/'+config.repo+'@'+config.branch+':'+root(a);
 const old=await get(db,a);
 if(old&&old.destination!==destination)fail('weekly_publication_destination_conflict');
 const getRequest=()=>db.prepare('SELECT * FROM season_weekly_archive_manual_requests WHERE league_id=? AND request_id=?').bind(a.leagueId,a.requestId).first();
 let request=await getRequest();
 if(!request){
  // Prior status evaluated inside the SQL statement, avoiding a race with a
  // cron lease; duplicate IDs do not fire the AFTER INSERT trigger.
  await db.prepare(`INSERT INTO season_weekly_archive_manual_requests(league_id,request_id,season_id,due_date,actor_tmid_number,requested_at,destination,prior_status)
 SELECT ?,?,?,?,?,?,?,COALESCE((SELECT status FROM season_weekly_archive_publications WHERE league_id=? AND season_id=? AND due_date=?),'not_started')
 WHERE NOT EXISTS(SELECT 1 FROM season_weekly_archive_manual_requests WHERE league_id=? AND request_id=?)`).bind(a.leagueId,a.requestId,a.seasonId,a.dueDate,a.actorTmidNumber,now,destination,...args(a),a.leagueId,a.requestId).run();
  request=await getRequest();
 }
 if(!request||request.season_id!==a.seasonId||request.due_date!==a.dueDate||request.actor_tmid_number!==a.actorTmidNumber||request.destination!==destination)fail('weekly_publication_request_conflict');
 const result=await readWeeklyPublicationStatus(db,a);
 if(result.status==='not_started')fail('weekly_publication_request_conflict');
 return {...result,requestRecorded:true,priorStatus:request.prior_status};
}
// Each call handles one file, or the final period manifest. File receipts are
// immutable, leased writes are fenced, and retries use original captured bytes.
export async function processWeeklyArchivePublication(env,leagueId,{now=clock(),finishClock=clock,fetcher=fetch,configuration,putFile,readCapture=readFrozenWeeklyArchiveCapture}={}){
 if(!allowed(env)||!key(leagueId)||!Number.isSafeInteger(now)||now<1)return {status:'disabled'};
 if(!configuration||!putFile){const io=await import('./season-archive-delivery.js');configuration??=io.seasonArchiveRepositoryConfiguration;putFile??=io.putArchiveGitHubFile;}
 const config=configuration(env),db=env.OPS_CONTROL_DB;
 await db.prepare("UPDATE season_weekly_archive_publications SET status='failed',lease_token=NULL,lease_until=0 WHERE league_id=? AND status='running' AND lease_until<=? AND failures>=5").bind(leagueId,now).run();
 const period=await db.prepare(`SELECT p.* FROM season_weekly_archive_periods p LEFT JOIN season_weekly_archive_publications j
 ON j.league_id=p.league_id AND j.season_id=p.season_id AND j.due_date=p.due_date
 WHERE p.league_id=? AND json_array_length(p.scopes_json)=(SELECT count(*) FROM season_weekly_archive_captures c WHERE c.league_id=p.league_id AND c.season_id=p.season_id AND c.due_date=p.due_date)
 AND (j.status IS NULL OR (j.failures<5 AND ((j.status IN('pending','retry') AND j.next_attempt_at<=?) OR (j.status='running' AND j.lease_until<=?))))
 ORDER BY p.due_date,p.season_id LIMIT 1`).bind(leagueId,now,now).first();
 if(!period)return {status:'idle'};
 const a={leagueId,seasonId:period.season_id,dueDate:period.due_date};
 if(!key(a.seasonId)||!dateKey(a.dueDate))fail('weekly_publication_scope_invalid');
 const scopes=validateScopes(JSON.parse(period.scopes_json)),destination=config.owner+'/'+config.repo+'@'+config.branch+':'+root(a);
 let job=await get(db,a);
 if(!job){
  await db.prepare("INSERT INTO season_weekly_archive_publications(league_id,season_id,due_date,destination,created_at,status,next_attempt_at) VALUES(?,?,?,?,?,'pending',?) ON CONFLICT DO NOTHING").bind(...args(a),destination,now,now).run();
  job=await get(db,a);
 }
 if(!job||job.destination!==destination)return {status:'destination_conflict'};
 const token=crypto.randomUUID();
 const claimed=await db.prepare(`UPDATE season_weekly_archive_publications SET status='running',failures=failures+1,lease_token=?,lease_until=?
 WHERE league_id=? AND season_id=? AND due_date=? AND failures=? AND failures<5 AND
 ((status IN('pending','retry') AND next_attempt_at<=?) OR (status='running' AND lease_until<=?))`).bind(token,now+LEASE,...args(a),job.failures,now,now).run();
 if(changes(claimed)!==1)return {status:'busy'};
 const finished=()=>Math.max(now,finishClock());
 const leaseCurrent=async()=>{const r=await get(db,a);return r?.status==='running'&&r.lease_token===token&&r.lease_until>finished();};
 try{
  const rows=(await db.prepare('SELECT * FROM season_weekly_archive_publication_files WHERE league_id=? AND season_id=? AND due_date=? ORDER BY scope_key,file_name LIMIT 276').bind(...args(a)).all()).results??[];
  if(rows.length>275)fail('weekly_publication_receipt_conflict');
  const scope=scopes.find(s=>!rows.some(r=>r.scope_key===s.scopeKey&&r.file_name==='manifest.json'));
  if(!scope){
   const body=manifestBody(await rootManifest(a,period,scopes,rows)),sha256=await fileHash(body);
   if(!await leaseCurrent())return {status:'lease_lost'};
   await putFile(fetcher,config,root(a)+'/manifest.json',body,sha256,'Archive Zenith weekly statistics observation');
   const done=await db.prepare("UPDATE season_weekly_archive_publications SET status='complete',failures=0,completed_at=?,manifest_sha256=?,lease_token=NULL,lease_until=0 WHERE league_id=? AND season_id=? AND due_date=? AND status='running' AND lease_token=? AND lease_until>?").bind(finished(),sha256,...args(a),token,finished()).run();
   return {status:changes(done)===1?'complete':'lease_lost'};
  }
  const info=await readCapture(db,env.RECORDINGS_BUCKET,a,scope),manifest=scopeManifest(a,scope,info);
  const known=rows.filter(r=>r.scope_key===scope.scopeKey);
  if(known.some(r=>!manifest.files.some(f=>f.name===r.file_name&&f.sha256===r.sha256&&f.bytes===r.byte_length)))fail('weekly_publication_receipt_conflict');
  const next=manifest.files.find(f=>!known.some(r=>r.file_name===f.name))??{name:'manifest.json'};
  const isManifest=next.name==='manifest.json',body=isManifest?manifestBody(manifest):info.archive.files[next.name],sha256=await fileHash(body),bytes=encode.encode(body).length;
  if(!isManifest&&(sha256!==next.sha256||bytes!==next.bytes))fail('weekly_publication_receipt_conflict');
  if(!await leaseCurrent())return {status:'lease_lost'};
  await putFile(fetcher,config,root(a)+'/'+scopePath(scope)+'/'+next.name,body,sha256,'Archive Zenith weekly statistics observation');
  const saved=await db.prepare(`INSERT INTO season_weekly_archive_publication_files(league_id,season_id,due_date,scope_key,file_name,sha256,byte_length,manifest_json,delivered_at)
 SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM season_weekly_archive_publications WHERE league_id=? AND season_id=? AND due_date=? AND status='running' AND lease_token=? AND lease_until>?) ON CONFLICT DO NOTHING`).bind(...args(a),scope.scopeKey,next.name,sha256,bytes,isManifest?JSON.stringify(manifest):null,finished(),...args(a),token,finished()).run();
  if(changes(saved)!==1)return {status:'lease_lost'};
  const done=await db.prepare("UPDATE season_weekly_archive_publications SET status='pending',failures=0,next_attempt_at=?,lease_token=NULL,lease_until=0 WHERE league_id=? AND season_id=? AND due_date=? AND status='running' AND lease_token=? AND lease_until>?").bind(finished(),...args(a),token,finished()).run();
  return {status:changes(done)===1?'progress':'lease_lost',scopeKey:scope.scopeKey,fileName:next.name};
 }catch{
  const failures=job.failures+1,status=failures>=5?'failed':'retry';
  const done=await db.prepare("UPDATE season_weekly_archive_publications SET status=?,next_attempt_at=?,lease_token=NULL,lease_until=0 WHERE league_id=? AND season_id=? AND due_date=? AND status='running' AND lease_token=? AND lease_until>?").bind(status,finished()+Math.min(21600,300*2**(failures-1)),...args(a),token,finished()).run();
  return {status:changes(done)===1?status:'lease_lost'};
 }
}
