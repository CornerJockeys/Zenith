import {availabilityEnabled,readFixtureAvailability} from "./team-availability.js";
import {getMatchSchedulingWindow} from "./windows.js";
import {deliverOperationalMessage} from "../discord-operational-delivery.js";
import {resolveOperationalDestination,readOperationalDestination} from "../discord-operational-routing.js";
import {validateOperationalChannel} from "../discord-destination-drafts.js";
import {LEAGUE_GUILD_ID} from "../discord-platform.js";

export const availabilityDiscordEnabled=env=>availabilityEnabled(env)&&env?.ZENITH_AVAILABILITY_DISCORD_ENABLED==="true"&&(env?.ZENITH_COMPETITION_ENVIRONMENT??"production")==="production";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const safe=x=>String(x??"").replace(/[\r\n\u0000-\u001f\u007f@<>\x60*_~|\\]/g," ").slice(0,100);
const refs=state=>({calendarRevision:state.calendarRevision,scheduleVersion:state.scheduleVersion,homeRevision:state.home?.revision??0,awayRevision:state.away?.revision??0});
const same=(a,b)=>Object.keys(a).every(k=>a[k]===b[k]);

// Query only eligible revision pairs not already queued. Missing reports get
// one reminder in the 24h before the existing scheduling deadline.
export async function queueAvailabilityNotices(env,db,leagueId,now=Math.floor(Date.now()/1000)){
 if(!db||!availabilityDiscordEnabled(env))return {queued:0};
 const rows=(await db.prepare(`WITH candidate AS (
  SELECT m.*,c.revision AS calendar_revision,
   COALESCE(p.deadline_at,CAST(json_extract(w.value,'$.deadlineAt') AS INTEGER)) AS deadline,
   COALESCE(p.window_ends_at,CAST(json_extract(w.value,'$.endsAt') AS INTEGER)) AS window_end,
   COALESCE((SELECT MAX(a.revision) FROM match_team_availability a WHERE a.league_id=m.league_id AND a.match_id=m.match_id AND a.schedule_version=m.schedule_version AND a.calendar_revision=c.revision AND a.team_key=m.home_team_key),0) AS home_revision,
   COALESCE((SELECT MAX(a.revision) FROM match_team_availability a WHERE a.league_id=m.league_id AND a.match_id=m.match_id AND a.schedule_version=m.schedule_version AND a.calendar_revision=c.revision AND a.team_key=m.away_team_key),0) AS away_revision
   FROM matches m JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id
   JOIN season_calendar_revisions c ON c.league_id=m.league_id AND c.season_id=m.season_id AND c.revision=(SELECT MAX(x.revision) FROM season_calendar_revisions x WHERE x.league_id=m.league_id AND x.season_id=m.season_id)
   JOIN json_each(c.config_json,'$.weeks') w ON json_extract(w.value,'$.key')=m.round_key AND json_extract(w.value,'$.kind')='regular'
   LEFT JOIN match_schedule_postponements p ON p.league_id=m.league_id AND p.match_id=m.match_id AND p.schedule_version=(SELECT MAX(x.schedule_version) FROM match_schedule_postponements x WHERE x.league_id=m.league_id AND x.match_id=m.match_id)
   WHERE m.league_id=? AND s.status='active' AND m.stage='regular' AND m.division IS NOT NULL AND m.status IN('unscheduled','proposal_open') AND m.scheduled_start_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)
 ), events AS (
  SELECT *,0 AS escalation,json_array('availability',league_id,match_id,schedule_version,calendar_revision,home_revision,away_revision) AS event_key FROM candidate
  WHERE window_end>? AND ((home_revision>0 AND away_revision>0) OR (deadline>? AND deadline<=?))
  UNION ALL
  SELECT *,1 AS escalation,json_array('availability-escalation',league_id,match_id,schedule_version,calendar_revision,home_revision,away_revision) AS event_key FROM candidate
  WHERE window_end>? AND home_revision>0 AND away_revision>0 AND deadline>? AND deadline<=?
 ) SELECT * FROM events WHERE NOT EXISTS(SELECT 1 FROM schedule_notification_outbox n WHERE n.event_id=events.event_key)
 ORDER BY deadline,match_id,escalation LIMIT 20`).bind(leagueId,now,now,now+86400,now,now,now+86400).all()).results??[];
 let queued=0;
 for(const match of rows){
  try{
   const window=await getMatchSchedulingWindow(db,leagueId,match,now);
   const state=await readFixtureAvailability(db,leagueId,match,window,now),reference=refs(state);
   if(!same(reference,{calendarRevision:match.calendar_revision,scheduleVersion:match.schedule_version,homeRevision:match.home_revision,awayRevision:match.away_revision}))continue;
   const escalation=match.escalation===1;
   const payload={matchId:match.match_id,...reference,actionId:crypto.randomUUID(),intent:state.overlap.state,deadlineAt:window.effective.deadlineAt,escalation};
   // Store a skipped evaluation for viable overlap, so it cannot starve other
   // fixtures in the bounded scan. A revised pair receives a new evaluation.
   const initialState=escalation&&state.overlap.state!=="no_overlap"?"skipped":"pending";
   const result=await db.prepare(`INSERT OR IGNORE INTO schedule_notification_outbox(event_id,league_id,match_id,schedule_version,kind,payload_json,next_attempt_at,created_at,state,completed_at)
   VALUES(?,?,?,?,'availability',?,?,?,?,?)`).bind(match.event_key,leagueId,match.match_id,state.scheduleVersion,JSON.stringify(payload),now,now,initialState,initialState==="skipped"?now:null).run();
   if(initialState==="pending")queued+=Number(result.meta?.changes??0);
  }catch(e){if(!e.status)throw e;}
 }
 return {queued};
}

export async function currentAvailabilityNotice(db,leagueId,payload,now=Math.floor(Date.now()/1000)){
 const match=await db.prepare("SELECT m.*,h.display_name AS home_name,a.display_name AS away_name FROM matches m JOIN franchises h ON h.league_id=m.league_id AND h.franchise_key=m.home_team_key JOIN franchises a ON a.league_id=m.league_id AND a.franchise_key=m.away_team_key JOIN seasons s ON s.league_id=m.league_id AND s.season_id=m.season_id AND s.status='active' WHERE m.league_id=? AND m.match_id=?").bind(leagueId,payload.matchId).first();
 if(!match||await db.prepare("SELECT 1 FROM match_outcome_events WHERE league_id=? AND match_id=?").bind(leagueId,payload.matchId).first())return null;
 try{
  const window=await getMatchSchedulingWindow(db,leagueId,match,now);
  const state=await readFixtureAvailability(db,leagueId,match,window,now);
  if(!same(refs(state),payload)||state.overlap.state!==payload.intent||window.effective.deadlineAt!==payload.deadlineAt)return null;
  if(payload.intent==="awaiting_submissions"&&window.effective.deadlineAt<=now)return null;
  if(payload.escalation&&(payload.intent!=="no_overlap"||window.effective.deadlineAt<=now||window.effective.deadlineAt>now+86400))return null;
  return {match,state};
 }catch(e){if(e.status)return null;throw e;}
}

export async function schedulingRecipientIds(db,leagueId,match,teamKeys,now){
 if(!teamKeys.length)return [];
 const rows=(await db.prepare(`SELECT DISTINCT p.discord_user_id AS id FROM franchise_staff_assignments f
 JOIN player_records p ON p.league_id=f.league_id AND p.tmid_number=f.tmid_number
 WHERE f.league_id=? AND f.franchise_key IN(?,?) AND f.status='active' AND f.starts_at<=? AND (f.ends_at IS NULL OR f.ends_at>?)
 AND p.membership_status='active' AND (f.position='gm' OR (f.position='captain' AND f.captain_season_id=? AND f.captain_division=?)) ORDER BY id LIMIT 20`)
 .bind(leagueId,teamKeys[0],teamKeys[1]??teamKeys[0],now,now,match.season_id,match.division).all()).results??[];
 return rows.map(r=>r.id).filter(snow);
}

export async function schedulingOpsIds(db,leagueId,match,now){
 const rows=(await db.prepare(`SELECT DISTINCT p.discord_user_id AS id FROM staff_assignments s
 JOIN player_records p ON p.league_id=s.league_id AND p.tmid_number=s.tmid_number
 WHERE s.league_id=? AND lower(s.department) IN('ops','operations') AND s.status='active' AND s.starts_at<=? AND (s.ends_at IS NULL OR s.ends_at>?)
 AND p.membership_status='active' AND (s.scope_type='league' OR (s.scope_type='division' AND s.scope_key=?) OR (s.scope_type='franchise' AND s.scope_key IN(?,?))) ORDER BY id LIMIT 20`)
 .bind(leagueId,now,now,match.division,match.home_team_key,match.away_team_key).all()).results??[];
 return rows.map(r=>r.id).filter(snow);
}
export function proposalButtons(id){
 if(!/^[a-f0-9-]{36}$/.test(id))return [];
 return [{type:1,components:[{type:2,style:3,label:"Accept time",custom_id:"zenith-av-accept:"+id},{type:2,style:4,label:"Reject time",custom_id:"zenith-av-reject:"+id}]}];
}
export function overlapComponents(actionId,starts){
 const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
 return starts.length?[{type:1,components:[{type:3,custom_id:"zenith-av-slot:"+actionId,placeholder:"Choose a match time (Eastern)",min_values:1,max_values:1,options:starts.slice(0,25).map(t=>({label:fmt.format(new Date(t*1000)),value:String(t)}))}]}]:[];
}
// Discord assigns the created public thread the source message ID. A GET
// before POST recovers an accepted but unconfirmed create; a second thread
// cannot be created from that same message. No private slot reports are posted.
export async function ensureNegotiationThread(env,db,leagueId,delivery,match,{fetcher=fetch,resolve=resolveOperationalDestination,read=readOperationalDestination}={}){
 if(!snow(delivery.messageId)||!snow(delivery.channelId))return {posted:false,skipped:true,error:"thread_source_unconfirmed"};
 const route=await resolve(env,db,leagueId,"scheduling",(e,id)=>validateOperationalChannel(e,id,null,{threads:true}));
 if(route.state!=="ready"||route.channelId!==delivery.channelId||route.scope!==delivery.routeScope)return {posted:false,error:"thread_route_unavailable"};
 const headers={Authorization:"Bot "+env.DISCORD_BOT_TOKEN,"Content-Type":"application/json"};
 const send=(path,options={})=>fetcher("https://discord.com/api/v10"+path,{headers,redirect:"error",signal:AbortSignal.timeout(10000),...options});
 const valid=body=>body?.id===delivery.messageId&&body.parent_id===delivery.channelId&&body.guild_id===LEAGUE_GUILD_ID&&body.type===11;
 try{
  const existing=await send("/channels/"+delivery.messageId);
  if(existing.ok)return valid(await existing.json())?{posted:true,threadId:delivery.messageId}:{posted:false,skipped:true,error:"thread_identity_mismatch"};
  if(existing.status!==404)return {posted:false};
  const current=await read(db,leagueId,"scheduling");
  if(current.state!=="candidate"||current.channelId!==route.channelId||current.scope!==route.scope)return {posted:false,skipped:true,error:"route_changed"};
  const created=await send("/channels/"+delivery.channelId+"/messages/"+delivery.messageId+"/threads",{method:"POST",body:JSON.stringify({name:("Schedule "+safe(match.home_name)+" vs "+safe(match.away_name)).slice(0,100),auto_archive_duration:1440})});
  if(created.ok&&valid(await created.json()))return {posted:true,threadId:delivery.messageId};
  return {posted:false};
 }catch{return {posted:false};}
}
export async function notifyAvailability(env,db,leagueId,payload,{deliver=deliverOperationalMessage,thread=ensureNegotiationThread,now=Math.floor(Date.now()/1000)}={}){
 if(!availabilityDiscordEnabled(env))return {posted:false,skipped:true,error:"availability_discord_disabled"};
 const current=await currentAvailabilityNotice(db,leagueId,payload,now);
 if(!current)return {posted:false,skipped:true,error:"superseded"};
 const {match,state}=current;
 const keys=payload.intent==="awaiting_submissions"?[...(!state.home?[match.home_team_key]:[]),...(!state.away?[match.away_team_key]:[])]:[match.home_team_key,match.away_team_key];
 const users=payload.escalation?await schedulingOpsIds(db,leagueId,match,now):await schedulingRecipientIds(db,leagueId,match,keys,now);
 const heading="**"+safe(match.home_name)+" vs "+safe(match.away_name)+"** — "+safe(match.round_key)+" · "+safe(match.division);
 const ping=users.map(id=>"<@"+id+">").join(" ");
 const deadline="Scheduling deadline: <t:"+payload.deadlineAt+":F>.";
 let content,components=[],key=env.OPERATIONAL_DELIVERY_KEY;
 if(payload.escalation){
  content=[heading,ping,"Operations assistance requested: no shared 60-minute window and the scheduling deadline is within 24 hours.",deadline,"Review the existing scheduling thread and help the teams agree a time. No forced scheduling or penalty occurs automatically."].join("\n");
  key=JSON.stringify(["availability-escalation",leagueId,match.match_id,state.scheduleVersion,state.calendarRevision]);
 }else if(payload.intent==="overlap"){
  const starts=state.overlap.starts;
  content=[heading,ping,"Both teams have reported mutually available 60-minute windows.",...starts.slice(0,25).map(t=>"<t:"+t+":F>"),starts.length>25?"Additional times are available in Zenith Activity → Matches.":"",deadline,"Choose a time, then both teams must explicitly accept the proposal. No match is automatically scheduled."].filter(Boolean).join("\n");
  components=overlapComponents(payload.actionId,starts);
 }else if(payload.intent==="no_overlap"){
  content=[heading,ping,"No shared 60-minute window was found. Please coordinate in the scheduling thread and update your team's submitted availability.",deadline].join("\n");
  key=JSON.stringify(["availability-negotiation",leagueId,match.match_id,state.scheduleVersion,state.calendarRevision]);
 }else{
  const missing=keys.map(k=>safe(k===match.home_team_key?match.home_name:match.away_name)).join(", ");
  content=[heading,ping,"Waiting for availability from "+missing+".",deadline,"Submit in Zenith Activity → Matches."].join("\n");
  key=JSON.stringify(["availability-missing",leagueId,match.match_id,state.scheduleVersion,state.calendarRevision,keys]);
 }
 const result=await deliver(env,db,leagueId,"scheduling",key,content,{components,mentionUsers:users});
 if(payload.escalation||payload.intent!=="no_overlap"||!result.posted)return result;
 return thread(env,db,leagueId,result,match);
}
