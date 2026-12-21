import {readMatchStatisticsArchivePreview,readReviewedScrimArchivePreview} from './competitive-archive-preview.js';
const clock=()=>Math.floor(Date.now()/1000);
const key=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const dateKey=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
const fail=x=>{throw Error(x)};
const encode=new TextEncoder(),MAX_BYTES=4000000;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
const etDate=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now*1000));
const enabled=env=>env?.ZENITH_COMPETITION_ENVIRONMENT==='production'&&!env.TEST_CONTROL_DB&&!env.TEST_RECORDINGS_BUCKET&&env.SEASON_WEEKLY_ARCHIVE_ENABLED==='true'&&env.SEASON_WEEKLY_ARCHIVE_CAPTURE_ENABLED==='true'&&!!env.OPS_CONTROL_DB&&!!env.RECORDINGS_BUCKET;
const args=a=>[a.leagueId,a.seasonId,a.dueDate];
const get=(db,a)=>db.prepare('SELECT * FROM season_weekly_archive_periods WHERE league_id=? AND season_id=? AND due_date=?').bind(...args(a)).first();
const getCapture=(db,a,scope)=>db.prepare('SELECT * FROM season_weekly_archive_captures WHERE league_id=? AND season_id=? AND due_date=? AND scope_key=?').bind(...args(a),scope.scopeKey).first();
const stages=['regular','playoffs','event'];
// Division/stage snapshots are independently timed, never represented as a
// simultaneous league-wide observation or a reconstruction of Monday noon.
export function weeklyArchiveScopes(divisions){
 if(!Array.isArray(divisions)||divisions.length<1||divisions.length>8||divisions.some(d=>!key(d))||new Set(divisions).size!==divisions.length)fail('weekly_archive_policy_unavailable');
 return [...[...divisions].sort().flatMap(division=>stages.map(stage=>({scopeKey:'match:'+division+':'+stage,kind:'match',division,stage}))),{scopeKey:'scrim:reviewed',kind:'reviewed_scrim'}];
}
function scheduleValues(s){return {weekdayEt:s.weekdayEt,hourEt:s.hourEt,minuteEt:s.minuteEt,timezone:s.timezone};}
function objectKey(a,scope){return ['leagues',a.leagueId,'seasons',a.seasonId,'weekly-archive-drafts',a.dueDate,scope.scopeKey+'.json'].map(encodeURIComponent).join('/');}
const filename=/^[a-z][a-z0-9_]*\.csv$/;
const matchNames=['matches.csv','match_maps.csv','match_round_players.csv','standings.csv','players.csv','teams.csv','player_teams.csv','player_maps.csv','team_maps.csv'];
async function verifyBundle(a,scope,archive,captureAt){
 const m=archive?.manifest;
 if(archive?.publicationAllowed!==false||m?.publicationAllowed!==false||m.status!=='draft_unapproved'||m.leagueId!==a.leagueId||m.seasonId!==a.seasonId||m.seasonCoverageComplete!==false||!Array.isArray(m.files)||!archive.files||archive.files['manifest.json']!==JSON.stringify(m,null,2)+'\n')fail('weekly_archive_bundle_invalid');
 if(scope.kind==='match'){
  if(m.schema!=='zenith.match-statistics-archive-preview.v1'||m.division!==scope.division||m.stage!==scope.stage||m.validatedPerformance!==false||m.sourceCoverageComplete!==true||!positive(m.projection?.asOf)||m.projection.asOf>captureAt)fail('weekly_archive_bundle_invalid');
 }else if(m.schema!=='zenith.reviewed-scrim-archive-preview.v1'||m.scope!=='reviewed_competitive_cache_only'||m.competitiveCreditAllowed!==false||m.scoringVerified!==false||!positive(m.asOf)||m.asOf>captureAt||captureAt-m.asOf>60)fail('weekly_archive_bundle_invalid');
 const names=m.files.map(f=>f.name),expected=scope.kind==='match'?matchNames:['reviewed_scrim_players.csv'];
 if(new Set(names).size!==names.length||expected.some(n=>!names.includes(n))||names.some(n=>!filename.test(n)||!expected.includes(n)&&!(scope.kind==='match'&&n==='conference_standings.csv'))||Object.keys(archive.files).length!==names.length+1)fail('weekly_archive_bundle_invalid');
 for(const f of m.files){
  const body=archive.files[f.name];
  if(typeof body!=='string'||!Number.isSafeInteger(f.rows)||f.rows<0||f.rows>10000||!body.endsWith('\r\n')||body.split('\r\n').length!==f.rows+2)fail('weekly_archive_bundle_invalid');
  const bytes=encode.encode(body);if(bytes.length!==f.bytes||await hash(bytes)!==f.sha256)fail('weekly_archive_bundle_invalid');
 }
}
async function readObject(bucket,path,a,scope,createdAt){
 const obj=await bucket.get(path);if(!obj)return null;
 if(typeof obj.size==='number'&&obj.size>MAX_BYTES)fail('weekly_archive_object_invalid');
 const bytes=new Uint8Array(await obj.arrayBuffer());
 if(bytes.length>MAX_BYTES)fail('weekly_archive_object_invalid');
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),capturedAt=value.capturedAt;
 if(value.schema!=='zenith.weekly-archive-capture.v1'||value.leagueId!==a.leagueId||value.seasonId!==a.seasonId||value.dueDate!==a.dueDate||value.scopeKey!==scope.scopeKey||!positive(capturedAt)||capturedAt<createdAt||etDate(capturedAt)!==a.dueDate)fail('weekly_archive_object_invalid');
 await verifyBundle(a,scope,value.archive,capturedAt);
 return {capturedAt,sha256:await hash(bytes),byteLength:bytes.length,objectKey:path,archive:value.archive};
}
// Readback for delivery: exact immutable D1 receipt and R2 bytes, never rebuild.
export async function readFrozenWeeklyArchiveCapture(db,bucket,a,scope){
 if(![a?.leagueId,a?.seasonId].every(key)||!dateKey(a.dueDate))fail('invalid_weekly_archive_scope');
 const p=await get(db,a);
 if(!p||!JSON.parse(p.scopes_json).some(x=>JSON.stringify(x)===JSON.stringify(scope)))fail('weekly_archive_capture_scope_mismatch');
 const receipt=await getCapture(db,a,scope);
 if(!receipt||receipt.object_key!==objectKey(a,scope))fail('weekly_archive_receipt_conflict');
 const info=await readObject(bucket,receipt.object_key,a,scope,p.created_at);
 if(!info||receipt.sha256!==info.sha256||receipt.byte_length!==info.byteLength||receipt.captured_at!==info.capturedAt)fail('weekly_archive_receipt_conflict');
 return info;
}
async function capture(db,bucket,a,period,scope,now,finishClock,readMatch,readScrim){
 const path=objectKey(a,scope);
 let info=await readObject(bucket,path,a,scope,period.created_at);
 if(!info){
  const base={leagueId:a.leagueId,seasonId:a.seasonId};
  const archive=scope.kind==='match'?await readMatch(db,{...base,division:scope.division,stage:scope.stage}):await readScrim(db,{...base,asOf:now});
  const capturedAt=Math.max(now,finishClock());
  if(etDate(capturedAt)!==a.dueDate)fail('weekly_archive_window_closed');
  await verifyBundle(a,scope,archive,capturedAt);
  const body=encode.encode(JSON.stringify({schema:'zenith.weekly-archive-capture.v1',...base,dueDate:a.dueDate,scopeKey:scope.scopeKey,capturedAt,archive}));
  if(body.length>MAX_BYTES)fail('weekly_archive_size_limit');
  // Immutable object is the write-ahead payload. Lost R2 or D1 acknowledgements
  // recover the original bytes rather than re-rendering with newer stats.
  try{await bucket.put(path,body,{onlyIf:new Headers({'If-None-Match':'*'}),httpMetadata:{contentType:'application/json'}});}catch{/* readback decides */}
  info=await readObject(bucket,path,a,scope,period.created_at);
  if(!info)fail('weekly_archive_write_unconfirmed');
 }
 await db.prepare('INSERT INTO season_weekly_archive_captures(league_id,season_id,due_date,scope_key,captured_at,object_key,sha256,byte_length) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(...args(a),scope.scopeKey,info.capturedAt,info.objectKey,info.sha256,info.byteLength).run();
 const receipt=await getCapture(db,a,scope);
 if(receipt?.sha256!==info.sha256||receipt.object_key!==info.objectKey||receipt.captured_at!==info.capturedAt||receipt.byte_length!==info.byteLength)fail('weekly_archive_receipt_conflict');
}
export async function readWeeklyArchiveStatus(db,a){
 if(![a?.leagueId,a?.seasonId].every(key)||!dateKey(a.dueDate))fail('invalid_weekly_archive_scope');
 const p=await get(db,a);
 if(!p)return {status:'not_started',planned:0,captured:0,publicationAllowed:false};
 const scopes=JSON.parse(p.scopes_json);
 const rows=(await db.prepare('SELECT scope_key,captured_at FROM season_weekly_archive_captures WHERE league_id=? AND season_id=? AND due_date=? ORDER BY scope_key').bind(...args(a)).all()).results??[];
 const captured=new Set(rows.map(r=>r.scope_key));
 if(rows.length>scopes.length||rows.some(r=>!scopes.some(s=>s.scopeKey===r.scope_key)))fail('weekly_archive_receipt_conflict');
 return {status:rows.length===scopes.length?'captured_draft':'pending',planned:scopes.length,captured:rows.length,missing:scopes.filter(s=>!captured.has(s.scopeKey)).map(s=>s.scopeKey),publicationAllowed:false};
}
// One scope per tick, only on the configured ET date after its due time. A
// missed week is never silently backfilled from newer source revisions.
export async function processWeeklyArchiveCapture(env,leagueId,{now=clock(),finishClock=clock,policy,schedule,readMatch=readMatchStatisticsArchivePreview,readScrim=readReviewedScrimArchivePreview}={}){
 if(!enabled(env)||!key(leagueId)||!positive(now))return {status:'disabled'};
 schedule??=(await import('./season-archive-operations.js')).weeklyArchiveSchedule;
 const due=schedule(env,now);
 if(due.latestDueDate!==etDate(now))return {status:'outside_window'};
 const db=env.OPS_CONTROL_DB,bucket=env.RECORDINGS_BUCKET;
 const active=(await db.prepare("SELECT season_id FROM seasons WHERE league_id=? AND status='active' ORDER BY season_id LIMIT 2").bind(leagueId).all()).results??[];
 if(active.length!==1||!key(active[0].season_id))return {status:'active_season_unavailable'};
 const a={leagueId,seasonId:active[0].season_id,dueDate:due.latestDueDate};
 policy??=(await import('./season-competition-policy.js')).getSeasonCompetitionPolicy;
 const p=await policy(db,leagueId,a.seasonId,now);
 if(!positive(p?.revision))return {status:'policy_unavailable'};
 const scopes=weeklyArchiveScopes(p.policy?.divisions),scopeJson=JSON.stringify(scopes),scheduleJson=JSON.stringify(scheduleValues(due));
 let period=await get(db,a);
 if(!period){
  await db.prepare('INSERT INTO season_weekly_archive_periods(league_id,season_id,due_date,schedule_json,policy_revision,scopes_json,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(...args(a),scheduleJson,p.revision,scopeJson,now).run();
  period=await get(db,a);
 }
 if(!period||period.policy_revision!==p.revision||period.scopes_json!==scopeJson||period.schedule_json!==scheduleJson)return {status:'period_context_changed'};
 const state=await readWeeklyArchiveStatus(db,a);
 if(state.status==='captured_draft')return state;
 // Rotate through pending scopes even when one projection is not ready.
 const idx=Math.floor(now/300)%scopes.length;
 const ordered=[...scopes.slice(idx),...scopes.slice(0,idx)];
 const scope=ordered.find(s=>state.missing.includes(s.scopeKey));
 try{await capture(db,bucket,a,period,scope,now,finishClock,readMatch,readScrim);}
 catch{return {status:'capture_deferred',scopeKey:scope.scopeKey};}
 return readWeeklyArchiveStatus(db,a);
}
