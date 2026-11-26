import {queueScheduleNotice} from "./notification-outbox.js";
import {normalizeFixtureDraft} from "./fixture-drafts.js";
import {getSeasonCalendar} from "./calendar-service.js";
import {validateFixturePlan} from "./generator.js";
const fail=x=>{throw Error(x)};
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,"0")).join("");
const validId=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
export async function previewFixtureImport(input){
 if(!Array.isArray(input?.rows)||input.rows.length<1||input.rows.length>100)fail("invalid_import_rows");
 const issues=[],rows=[];
 for(const [i,row] of input.rows.entries())try{rows.push(normalizeFixtureDraft(row));}catch(e){issues.push({row:i+1,error:e.message});}
 return {ready:issues.length===0,issues,rows,contentHash:issues.length?null:await hash(rows)};
}
export async function importFixtureDrafts(db,leagueId,actor,input){
 if(input?.confirm!==true||!validId(input.batchId))fail("invalid_import_confirmation");
 const p=await previewFixtureImport(input);
 if(!p.ready||p.contentHash!==input.contentHash)fail("fixture_import_changed");
 const find=()=>db.prepare("SELECT * FROM fixture_import_batches WHERE league_id=? AND batch_id=?").bind(leagueId,input.batchId).first();
 const result=r=>({batchId:r.batch_id,draftIds:JSON.parse(r.draft_ids_json),contentHash:r.content_hash});
 const old=await find();if(old){if(old.content_hash!==p.contentHash)fail("fixture_import_changed");return result(old);}
 const ids=p.rows.map(()=>crypto.randomUUID()),now=Math.floor(Date.now()/1000);
 const rows=p.rows.map((fields,i)=>({id:ids[i],fields:JSON.stringify(fields)}));
 try{await db.batch([
 db.prepare("INSERT INTO fixture_import_batches(league_id,batch_id,content_hash,draft_ids_json,actor_tmid_number,created_at) VALUES(?,?,?,?,?,?)").bind(leagueId,input.batchId,p.contentHash,JSON.stringify(ids),actor,now),
 db.prepare("INSERT INTO fixture_draft_revisions(league_id,draft_id,revision,status,fields_json,actor_tmid_number,created_at) SELECT ?,json_extract(value,'$.id'),1,'draft',json_extract(value,'$.fields'),?,? FROM json_each(?)").bind(leagueId,actor,now,JSON.stringify(rows))
 ]);}catch(e){const race=await find();if(race&&race.content_hash===p.contentHash)return result(race);throw e;}
 return result(await find());
}
export async function auditFixtureSchedule(db,leagueId,seasonId,division){
 const cal=await getSeasonCalendar(db,leagueId,seasonId),d=cal.config?.divisions.find(d=>d.key===division);
 if(!d)fail("division_not_found");
 const {results}=await db.prepare("SELECT match_id AS matchId,round_key AS roundKey,division,home_team_key AS homeTeamKey,away_team_key AS awayTeamKey FROM matches WHERE league_id=? AND season_id=? AND stage='regular' AND division=? AND status<>'cancelled' ORDER BY match_id LIMIT 1001").bind(leagueId,seasonId,division).all();
 const fixtures=results??[],issues=[],weeks=cal.config.weeks.filter(w=>w.kind==="regular");
 const teamMap=new Map(d.teams.map(t=>[t.key,t.conference])),pair=(a,b)=>JSON.stringify([a,b].sort());
 const counts=new Map(),seen=new Set();
 for(const f of fixtures){
 const k=JSON.stringify([f.roundKey,pair(f.homeTeamKey,f.awayTeamKey)]);
 if(seen.has(k))issues.push({kind:"duplicate_fixture",matchId:f.matchId});seen.add(k);
 if(!weeks.some(w=>w.key===f.roundKey)||!teamMap.has(f.homeTeamKey)||!teamMap.has(f.awayTeamKey)||f.homeTeamKey===f.awayTeamKey)issues.push({kind:"invalid_fixture",matchId:f.matchId});
 const key=pair(f.homeTeamKey,f.awayTeamKey);counts.set(key,(counts.get(key)??0)+1);
 }
 const bounds=(kind,n,b,extra)=>{if(n<b.min||n>b.max)issues.push({kind,actual:n,min:b.min,max:b.max,...extra});};
 for(const t of d.teams){
 const games=fixtures.filter(f=>f.homeTeamKey===t.key||f.awayTeamKey===t.key),opponents=games.map(f=>f.homeTeamKey===t.key?f.awayTeamKey:f.homeTeamKey);
 for(const w of weeks){const q=d.weeklyQuotas[w.key],expected=Object.hasOwn(q.overrides,t.key)?q.overrides[t.key]:q.default;bounds("weekly_quota",games.filter(f=>f.roundKey===w.key).length,{min:expected,max:expected},{team:t.key,week:w.key});}
 bounds("cross_conference_games",opponents.filter(o=>teamMap.has(o)&&teamMap.get(o)!==t.conference).length,d.constraints.crossConferenceGames,{team:t.key});
 bounds("opponent_diversity",new Set(opponents).size,{min:d.constraints.minUniqueOpponents,max:24},{team:t.key});
 bounds("home_away_balance",Math.abs(games.filter(f=>f.homeTeamKey===t.key).length-games.filter(f=>f.awayTeamKey===t.key).length),{min:0,max:1},{team:t.key});
 for(const u of d.teams)if(t.key<u.key)bounds("pair_bounds",counts.get(pair(t.key,u.key))??0,t.conference===u.conference?d.constraints.sameConference:d.constraints.crossConference,{teams:[t.key,u.key]});
 }
 for(const r of d.constraints.rivalries)bounds("rivalry",counts.get(pair(...r.teams))??0,r,{teams:r.teams});
 return {seasonId,division,calendarRevision:cal.revision,fixtureCount:fixtures.length,valid:validateFixturePlan(cal.config,division,fixtures),issues:issues.slice(0,500),truncated:issues.length>500||fixtures.length>1000};
}
export async function administerFixture(db,leagueId,actor,input){
 if(input?.confirm!==true||!validId(input.matchId)||!Number.isSafeInteger(input.expectedRevision)||!Number.isSafeInteger(input.expectedScheduleVersion)||!["room","cancel"].includes(input.kind)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_fixture_action");
 const m=await db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,input.matchId).first();
 if(!m)fail("match_not_found");
 if(m.fixture_admin_revision!==input.expectedRevision||m.schedule_version!==input.expectedScheduleVersion)fail("fixture_revision_conflict");
 if(["played","cancelled"].includes(m.status))fail("fixture_locked");
 const room=input.kind==="room"?normalizeFixtureDraft({roomNumber:input.roomNumber}).roomNumber:m.manual_room_number;
 const now=Math.floor(Date.now()/1000),actionId=crypto.randomUUID(),revision=m.fixture_admin_revision+1;
 // Never cancel a fixture with any match evidence, check-in, NCP, provider room or completed result.
 const protectedSql=["match_replay_submissions","match_submission_receipts","match_outcome_events","match_ncp_cases","match_play_confirmations","match_room_assignments","match_checkin_prompts","match_completion_observations","match_verification_snapshots"].map(t=>"NOT EXISTS(SELECT 1 FROM "+t+" x WHERE x.league_id=matches.league_id AND x.match_id=matches.match_id)").join(" AND ");
 const cancel=input.kind==="cancel";
 const guard="EXISTS(SELECT 1 FROM matches WHERE league_id=? AND match_id=? AND fixture_admin_revision=? AND schedule_commit_token=?)";
 const args=[leagueId,m.match_id,revision,actionId];
 // Advance schedule version for cancellation; room annotation does not change competitive identity.
 const writes=await db.batch([
 db.prepare("UPDATE matches SET manual_room_number=?,fixture_admin_revision=?,schedule_commit_token=?,updated_at=?"+(cancel?",status='cancelled',schedule_version=schedule_version+1":"")+" WHERE league_id=? AND match_id=? AND fixture_admin_revision=? AND schedule_version=? AND status IN('unscheduled','proposal_open','scheduled') AND "+protectedSql).bind(room,revision,actionId,now,leagueId,m.match_id,input.expectedRevision,input.expectedScheduleVersion),
 db.prepare("INSERT INTO fixture_admin_actions(action_id,league_id,match_id,actor_tmid_number,kind,reason,before_json,after_json,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE "+guard).bind(actionId,leagueId,m.match_id,actor,input.kind,input.reason.trim(),JSON.stringify({room:m.manual_room_number,status:m.status,scheduleVersion:m.schedule_version}),JSON.stringify({room,status:cancel?"cancelled":m.status,scheduleVersion:m.schedule_version+(cancel?1:0)}),now,...args),
 ...(cancel?[queueScheduleNotice(db,{eventId:"cancel:"+actionId,leagueId,matchId:m.match_id,version:m.schedule_version+1,kind:"override",payload:{cancelled:true,actorTmidNumber:actor,reason:input.reason.trim()},now,guard,args}),db.prepare("UPDATE match_schedule_proposals SET status='superseded',resolved_at=?,resolved_by_tmid_number=?,resolution_note='Fixture cancelled by administrator' WHERE league_id=? AND match_id=? AND status='open' AND "+guard).bind(now,actor,leagueId,m.match_id,...args)]:[])
 ]);
 if(!writes[0]?.meta?.changes)fail("fixture_locked");
 return {matchId:m.match_id,revision,scheduleVersion:m.schedule_version+(cancel?1:0),status:cancel?"cancelled":m.status,roomNumber:room,actionId};
}
export async function listFixtureAdministration(db,leagueId,seasonId){
 const {results}=await db.prepare("SELECT match_id AS matchId,round_key AS roundKey,division,home_team_key AS homeTeamKey,away_team_key AS awayTeamKey,status,manual_room_number AS roomNumber,fixture_admin_revision AS revision,schedule_version AS scheduleVersion FROM matches WHERE league_id=? AND season_id=? ORDER BY round_key,match_id LIMIT 1001").bind(leagueId,seasonId).all();
 return {fixtures:(results??[]).slice(0,1000),truncated:(results??[]).length>1000};
}

export async function listScheduleDelivery(db,leagueId){
 const outbox=await db.prepare("SELECT event_id AS eventId,match_id AS matchId,kind,state,attempts,next_attempt_at AS nextAttemptAt,last_error AS lastError FROM schedule_notification_outbox WHERE league_id=? AND state IN('pending','failed') ORDER BY state='failed' DESC,next_attempt_at LIMIT 100").bind(leagueId).all();
 const checkins=await db.prepare("SELECT match_id AS matchId,schedule_version AS scheduleVersion,delivery_status AS state,attempts,next_attempt_at AS nextAttemptAt FROM match_checkin_prompts WHERE league_id=? AND delivery_status IN('pending','failed') ORDER BY attempts DESC,next_attempt_at LIMIT 100").bind(leagueId).all();
 return {notices:outbox.results??[],checkins:checkins.results??[]};
}
export async function retryScheduleDelivery(db,leagueId,actor,input){
 if(input?.confirm!==true||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500||!["notice","checkin"].includes(input.kind))fail("invalid_delivery_retry");
 const now=Math.floor(Date.now()/1000);
 // A retry is explicitly authorized; no direct send from the admin route.
 if(input.kind==="notice"){
 if(typeof input.eventId!=="string"||input.eventId.length>512)fail("invalid_delivery_retry");
 const row=await db.prepare("SELECT * FROM schedule_notification_outbox WHERE league_id=? AND event_id=?").bind(leagueId,input.eventId).first();
 if(!row||row.state!=="failed")fail("delivery_not_retryable");
 const token=crypto.randomUUID();
 const writes=await db.batch([
 db.prepare("UPDATE schedule_notification_outbox SET state='pending',attempts=0,next_attempt_at=?,completed_at=NULL,lease_token=?,lease_until=NULL WHERE league_id=? AND event_id=? AND state='failed'").bind(now,token,leagueId,input.eventId),
 db.prepare("INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) SELECT ?,?,'admin.schedule.delivery.retry',?,?,'activity',?,?,? WHERE EXISTS(SELECT 1 FROM schedule_notification_outbox WHERE league_id=? AND event_id=? AND lease_token=?)").bind(crypto.randomUUID(),leagueId,now,actor,JSON.stringify({eventId:input.eventId,reason:input.reason.trim(),previousAttempts:row.attempts}),JSON.stringify({state:"pending"}),now,leagueId,input.eventId,token)
 ]);
 if(!writes[0]?.meta?.changes)fail("delivery_not_retryable");
 }else{
 if(!validId(input.matchId)||!Number.isSafeInteger(input.scheduleVersion))fail("invalid_delivery_retry");
 const token=crypto.randomUUID();
 const writes=await db.batch([
 db.prepare("UPDATE match_checkin_prompts SET attempts=0,next_attempt_at=?,delivery_status='pending',lease_token=?,lease_until=NULL WHERE league_id=? AND match_id=? AND schedule_version=? AND delivery_status='failed' AND attempts>=8 AND (lease_until IS NULL OR lease_until<=?)").bind(now,token,leagueId,input.matchId,input.scheduleVersion,now),
 db.prepare("INSERT INTO ops_audit_events(event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) SELECT ?,?,'admin.checkin.delivery.retry',?,?,'activity',?,?,? WHERE EXISTS(SELECT 1 FROM match_checkin_prompts WHERE league_id=? AND match_id=? AND schedule_version=? AND lease_token=?)").bind(crypto.randomUUID(),leagueId,now,actor,JSON.stringify({matchId:input.matchId,scheduleVersion:input.scheduleVersion,reason:input.reason.trim()}),JSON.stringify({state:"pending"}),now,leagueId,input.matchId,input.scheduleVersion,token)
 ]);
 if(!writes[0]?.meta?.changes)fail("delivery_not_retryable");
 }
 return {status:"queued"};
}
