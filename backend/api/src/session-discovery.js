import {authorizeCapabilityRequest} from "./capability-sessions.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const PAGE=10;
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const identity=(db,a)=>db.prepare("SELECT membership_status FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=?").bind(a.leagueId,a.tmidNumber,a.discordUserId).first();
function parseCursor(value,a,now,kindFilter){
 if(value==null)return null;
 try{
  if(typeof value!=="string"||value.length>1024||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();
  const c=JSON.parse(atob(value.replace(/-/g,"+").replace(/_/g,"/")));
  if(c.v!==1||(c.filter??null)!==kindFilter||c.league!==a.leagueId||c.actor!==a.tmidNumber||c.environment!==a.environment||!pos(c.asOf)||c.asOf>now||now-c.asOf>300||!Number.isSafeInteger(c.generation)||c.generation<0||!pos(c.time)||!["matches","scrims"].includes(c.kind)||!key(c.id))throw Error();
  return c;
 }catch{fail("invalid_or_expired_discovery_cursor");}
}
const cursorFor=(a,asOf,g,row,kindFilter)=>btoa(JSON.stringify({v:1,...(kindFilter?{filter:kindFilter}:{}),league:a.leagueId,actor:a.tmidNumber,environment:a.environment,asOf,generation:g,time:row.sort_time,kind:row.kind,id:row.id})).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
// One statement per page. Re-evaluate all actor scope constraints on every read.
// Cursor is not authority; this is a live discovery list, not a verification case.
const PAGE_SQL=`
WITH args(league,actor,as_of,auth_now,testing,after_time,after_kind,after_id,kind_filter,room_login) AS (VALUES(?,?,?,?,?,?,?,?,?,?)),
 candidates AS (
 SELECT 'matches' AS kind,m.match_id AS id,m.season_id,m.status,m.scheduled_start_at AS sort_time,
 m.schedule_version,CAST(m.schedule_version AS TEXT) AS scope_token,m.round_key,m.division,m.home_team_key,m.away_team_key,
 h.display_name AS home_name,w.display_name AS away_name,NULL AS queue_key,NULL AS policy
 FROM args a JOIN matches m ON m.league_id=a.league
 JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id
 JOIN franchises h ON h.league_id=m.league_id AND h.franchise_key=m.home_team_key
 JOIN franchises w ON w.league_id=m.league_id AND w.franchise_key=m.away_team_key
 WHERE s.status='active' AND (a.testing=0 OR s.season_id='sandbox-weekend')
 AND m.status IN ('scheduled','played') AND m.scheduled_start_at BETWEEN a.as_of-86400 AND a.as_of+604800
 AND (EXISTS(SELECT 1 FROM season_roster_memberships r WHERE r.league_id=m.league_id AND r.season_id=m.season_id AND r.tmid_number=a.actor AND r.franchise_key IN (m.home_team_key,m.away_team_key) AND r.status='active' AND r.joined_at<=a.auth_now AND (r.left_at IS NULL OR r.left_at>a.auth_now))
 OR EXISTS(SELECT 1 FROM franchise_staff_assignments f WHERE f.league_id=m.league_id AND f.tmid_number=a.actor AND f.franchise_key IN (m.home_team_key,m.away_team_key) AND f.position IN ('gm','agm','captain') AND (f.position<>'captain' OR (f.captain_season_id=m.season_id AND f.captain_division=m.division)) AND f.status='active' AND f.starts_at<=a.auth_now AND (f.ends_at IS NULL OR f.ends_at>a.auth_now)))
 UNION ALL
 SELECT 'scrims',x.scrim_id,x.season_id,x.status,x.created_at,NULL,p.plan_sha256,NULL,NULL,NULL,NULL,NULL,NULL,x.queue_key,x.policy
 FROM args a JOIN scrim_intake_participants sp ON sp.league_id=a.league AND sp.tmid_number=a.actor
 JOIN scrim_intake_sessions x ON x.league_id=sp.league_id AND x.scrim_id=sp.scrim_id
 JOIN seasons s ON s.league_id=x.league_id AND s.season_id=x.season_id
 LEFT JOIN scrim_frozen_plans p ON p.league_id=x.league_id AND p.scrim_id=x.scrim_id
 WHERE s.status='active' AND (a.testing=0 OR s.season_id='sandbox-weekend') AND x.created_at<=a.as_of
 AND (x.status='collecting' OR (x.status='closed' AND x.closed_at BETWEEN a.as_of-86400 AND a.as_of))
 ), page AS (
 SELECT c.* FROM candidates c CROSS JOIN args a
 WHERE (a.kind_filter IS NULL OR c.kind=a.kind_filter) AND (c.sort_time,c.kind,c.id)>(a.after_time,a.after_kind,a.after_id)
 AND (a.room_login IS NULL OR (
   ((c.kind='matches' AND c.status='scheduled') OR (c.kind='scrims' AND c.status='collecting'))
   AND EXISTS(SELECT 1 FROM current_session_room_assignments rr
    WHERE rr.league_id=a.league AND rr.session_kind=CASE c.kind WHEN 'matches' THEN 'match' ELSE 'scrim' END
     AND rr.session_id=c.id AND rr.season_id=c.season_id AND rr.scope_token=c.scope_token
     AND rr.state='reported_ready' AND rr.server_login=a.room_login COLLATE BINARY)
   OR (c.kind='scrims' AND c.status='collecting' AND EXISTS(
     SELECT 1 FROM scrim_manual_room_contexts mr
     JOIN scrim_frozen_plans fp ON fp.league_id=mr.league_id AND fp.scrim_id=mr.scrim_id
     JOIN scrim_plan_activations act ON act.league_id=fp.league_id AND act.scrim_id=fp.scrim_id AND act.plan_sha256=fp.plan_sha256
     JOIN recorder_room_whitelist w ON w.league_id=mr.league_id AND w.server_login=mr.server_login AND w.enabled=1
     WHERE mr.league_id=a.league AND mr.scrim_id=c.id AND mr.scope_token=c.scope_token
       AND fp.plan_sha256=c.scope_token AND mr.server_login=a.room_login COLLATE BINARY))))
 ORDER BY c.sort_time,c.kind,c.id LIMIT 11
 )
 SELECT p.*,COALESCE(r.revision,CASE WHEN m.scrim_id IS NOT NULL THEN 1 END) AS room_revision,COALESCE(r.scope_token,m.scope_token) AS room_scope,COALESCE(r.season_id,CASE WHEN m.scrim_id IS NOT NULL THEN p.season_id END) AS room_season,
 COALESCE(r.state,CASE WHEN m.scrim_id IS NOT NULL THEN 'reported_ready' END) AS room_state,COALESCE(r.room_name,m.room_name) AS room_name,COALESCE(r.server_login,m.server_login) AS server_login,COALESCE(r.provider,CASE WHEN m.scrim_id IS NOT NULL THEN 'manual' END) AS provider,r.activity_id,r.internal_room_id
 FROM page p CROSS JOIN args a LEFT JOIN current_session_room_assignments r
 ON r.league_id=a.league AND r.session_kind=CASE p.kind WHEN 'matches' THEN 'match' ELSE 'scrim' END AND r.session_id=p.id
 LEFT JOIN scrim_manual_room_contexts m ON p.kind='scrims' AND m.league_id=a.league AND m.scrim_id=p.id
 ORDER BY p.sort_time,p.kind,p.id`;
function project(r){
 const stale=r.room_revision!=null&&(r.scope_token==null||r.room_scope!==r.scope_token||r.room_season!==r.season_id);
 const ready=r.room_state==="reported_ready"&&!stale;
 return {sessionType:r.kind,sessionId:r.id,seasonId:r.season_id,status:r.status,sortTime:r.sort_time,
  scheduledStartAt:r.kind==="matches"?r.sort_time:null,scheduleVersion:r.schedule_version??null,scopeToken:r.scope_token??null,
  roundKey:r.round_key??null,division:r.division??null,homeTeam:r.home_team_key?{key:r.home_team_key,name:r.home_name}:null,awayTeam:r.away_team_key?{key:r.away_team_key,name:r.away_name}:null,
  queueKey:r.queue_key??null,policy:r.policy??null,
  expectedRoom:r.room_revision==null?null:{assignmentRevision:r.room_revision,status:stale||r.room_state==="uncertain"?"failed":ready?"ready":r.room_state,stale,authority:"reported_only",roomName:stale?null:r.room_name,serverLogin:ready?r.server_login:null,provider:stale?null:r.provider,activityId:ready?r.activity_id:null,internalRoomId:ready?r.internal_room_id:null},
  joinAuthorized:false,automaticBindingAllowed:false};
}
export async function discoverPlayerSessions(db,a,{now=Math.floor(Date.now()/1000),cursor=null,kindFilter=null,roomLogin=null}={}){
 if(roomLogin!==null&&(cursor!==null||typeof roomLogin!=="string"||! /^[A-Za-z0-9_-]{1,120}$/.test(roomLogin)))fail("invalid_discovery_scope");
 if(![null,"matches","scrims"].includes(kindFilter)||!key(a.leagueId)||!pos(a.tmidNumber)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!["testing","production"].includes(a.environment)||!pos(now))fail("invalid_discovery_scope");
 if((await identity(db,a))?.membership_status!=="active")fail("active_player_required");
 const c=parseCursor(cursor,a,now,kindFilter),asOf=c?.asOf??now,g=await generation(db,a.leagueId);
 if(c&&c.generation!==g)fail("discovery_context_changed");
 const args=[a.leagueId,a.tmidNumber,asOf,now,Number(a.environment==="testing"),c?.time??0,c?.kind??"",c?.id??"",kindFilter,roomLogin];
 const read=async()=> (await db.prepare(PAGE_SQL).bind(...args).all()).results??[];
 const rows=await read();
 if(rows.some(r=>!key(r.id)||!key(r.season_id)||!pos(r.sort_time)))fail("discovery_context_changed");
 if(JSON.stringify(rows)!==JSON.stringify(await read())||g!==await generation(db,a.leagueId)||(await identity(db,a))?.membership_status!=="active")fail("discovery_context_changed");
 const page=rows.slice(0,PAGE),hasMore=rows.length>PAGE;
 return {schema:"zenith.session-discovery.v1",asOf,generation:g,sessions:page.map(project),hasMore,nextCursor:hasMore?cursorFor(a,asOf,g,page.at(-1),kindFilter):null,
  coverage:"relevant_live_list",manualCaptureAllowed:true,automaticBindingAllowed:false,joinAuthorized:false};
}
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function handleRecorderDiscovery(request,url,env,leagueId){
 if(request.method!=="GET")return reply({error:"method_not_allowed"},405);
 if(!env?.OPS_CONTROL_DB)return reply({error:"discovery_unavailable"},503);
 const auth=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
 if(!auth.ok)return auth.response;
 if(auth.session.source!=="recorder"||!auth.session.deviceId)return reply({error:"recorder_device_required"},403);
 const a={leagueId,tmidNumber:auth.session.actor.tmidNumber,discordUserId:auth.session.actor.discordUserId,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"};
 if([...url.searchParams.keys()].some(k=>k!=="cursor")||url.searchParams.getAll("cursor").length>1)return reply({error:"invalid_discovery_query"},400);
 try{
  const result=await discoverPlayerSessions(env.OPS_CONTROL_DB,a,{cursor:url.searchParams.get("cursor")});
  const fresh=await authorizeCapabilityRequest(request,env,leagueId,"submission.upload");
  if(!fresh.ok)return fresh.response;
  return reply(result);
 }catch(e){
  const code=e?.message;
  if(code==="active_player_required")return reply({error:code},403);
  if(code==="invalid_or_expired_discovery_cursor")return reply({error:code},400);
  if(code==="discovery_context_changed")return reply({error:code},409);
  return reply({error:"discovery_unavailable"},503);
 }
}
