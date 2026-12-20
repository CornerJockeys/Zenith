import {readMatchPickBanDraft,readCurrentPickBanPool} from "./match-pick-ban-drafts.js";
import {replayPickBanDraft,applyPickBanDraftAction} from "./pick-ban-preview.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
import {getSchedulingAccess,assignmentCoversScope} from "./franchise-access.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min)=>Number.isSafeInteger(x)&&x>=min;
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const match=(db,a)=>db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(a.leagueId,a.matchId).first();
const session=(db,a,v)=>db.prepare("SELECT * FROM match_pick_ban_team_sessions WHERE league_id=? AND match_id=? AND schedule_version=?").bind(a.leagueId,a.matchId,v).first();
const events=async(db,a,v)=>(await db.prepare("SELECT * FROM match_pick_ban_team_actions WHERE league_id=? AND match_id=? AND schedule_version=? ORDER BY turn_index LIMIT 33").bind(a.leagueId,a.matchId,v).all()).results??[];
const action=r=>({turnIndex:r.turn_index,side:r.side,action:r.action,mapKey:r.map_key,at:r.recorded_at});
const positions=x=>Array.isArray(x)&&x.length>=1&&x.length<=3&&new Set(x).size===x.length&&x.every(p=>["gm","agm","captain"].includes(p));
async function context(db,a,now){
 const generation=await gen(db,a.leagueId),m=await match(db,a);if(!m)fail("pick_ban_match_not_found");
 const s=await session(db,a,m.schedule_version);
 if(!s)return {m,s:null,generation};
 const draft=JSON.parse(s.draft_json),rows=await events(db,a,m.schedule_version),p=await getSeasonCompetitionPolicy(db,a.leagueId,m.season_id,m.scheduled_start_at);
 const pool=await readCurrentPickBanPool(db,a,m);
 const stale=m.status!=="scheduled"||m.season_id!==s.season_id||m.home_team_key!==s.home_team_key||m.away_team_key!==s.away_team_key||p?.revision!==s.policy_revision||pool?.poolRevision!==draft.poolRevision;
 if(generation!==await gen(db,a.leagueId))fail("pick_ban_team_context_changed");
 return {m,s,draft,rows,generation,stale,state:replayPickBanDraft(draft,rows.map(action),{now})};
}
export async function authorizeMatchPickBanTeamSession(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const i=a.input;
 if(i?.confirm!==true||i.attestRulesApproved!==true||!positions(i.positions)||!int(i.expectedGeneration,0)||!int(i.expectedScheduleVersion,1)||!int(i.expectedPolicyRevision,1)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_pick_ban_team_session");
 const view=await readMatchPickBanDraft(db,a,{now}),m=await match(db,a);
 if(!view.entry||view.stale||view.generation!==i.expectedGeneration||view.scheduleVersion!==i.expectedScheduleVersion||view.entry.draft.opensAt<now)fail("pick_ban_team_context_changed");
 const p=await getSeasonCompetitionPolicy(db,a.leagueId,m.season_id,m.scheduled_start_at);
 if(!p||p.revision!==i.expectedPolicyRevision||p.policy.scoring?.mapCount!==view.entry.draft.mapCount)fail("pick_ban_team_policy_unconfirmed");
 const original=await db.prepare("SELECT draft_json FROM match_pick_ban_draft_history WHERE league_id=? AND match_id=? AND schedule_version=? AND revision=1").bind(a.leagueId,a.matchId,m.schedule_version).first();
 if(!original)fail("pick_ban_team_context_changed");
 try{await db.prepare("INSERT INTO match_pick_ban_team_sessions(league_id,match_id,schedule_version,season_id,home_team_key,away_team_key,draft_json,policy_revision,positions_json,expected_generation,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.matchId,m.schedule_version,m.season_id,m.home_team_key,m.away_team_key,original.draft_json,p.revision,JSON.stringify([...i.positions].sort()),i.expectedGeneration,a.actorTmidNumber,i.reason.trim(),now).run();}
 catch(e){if(String(e.message).includes("pick_ban_team_context_changed")||String(e.message).includes("UNIQUE constraint"))fail("pick_ban_team_context_changed");throw e;}
 return {scheduleVersion:m.schedule_version,policyRevision:p.revision,teamActions:0,providerWriteAllowed:false,officialMapAssignment:false};
}
function teamAccess(access,c,side){
 const team=side==="home"?c.m.home_team_key:c.m.away_team_key,other=side==="home"?c.m.away_team_key:c.m.home_team_key;
 const allowed=JSON.parse(c.s.positions_json);
 if(!access.actorTmidNumber||access.franchiseAssignments.some(x=>x.franchiseKey===other))fail("franchise_authority_required");
 const assignment=access.franchiseAssignments.find(x=>assignmentCoversScope(x,team,c.m.season_id,c.m.division)&&allowed.includes(x.position));
 if(!assignment||assignment.tmidNumber!==access.actorTmidNumber)fail("franchise_authority_required");
 return assignment;
}
export async function readMatchPickBanForTeam(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const c=await context(db,a,now),access=await getSchedulingAccess(db,a.leagueId,a.discordUserId);
 if(!access.actorTmidNumber||!access.franchiseAssignments.some(x=>[c.m.home_team_key,c.m.away_team_key].some(team=>assignmentCoversScope(x,team,c.m.season_id,c.m.division))))fail("franchise_authority_required");
 if(!c.s)return {scheduleVersion:c.m.schedule_version,status:"unconfigured",providerWriteAllowed:false};
 let canAct=false;if(!c.stale&&c.state.status==="awaiting_turn")try{teamAccess(access,c,c.state.nextTurn.side);canAct=true;}catch{}
 const locked=await readMatchPickBanMapLock(db,{leagueId:a.leagueId,matchId:a.matchId,scheduleVersion:c.m.schedule_version,seasonId:c.m.season_id,scheduledStartAt:c.m.scheduled_start_at,homeTeamKey:c.m.home_team_key,awayTeamKey:c.m.away_team_key});
 if(c.generation!==await gen(db,a.leagueId))fail("pick_ban_team_context_changed");
 return {scheduleVersion:c.m.schedule_version,generation:c.generation,stale:c.stale,state:c.state,canAct,mapLock:locked,providerWriteAllowed:false,officialMapAssignment:locked?.status==="locked"};
}
export async function actMatchPickBanForTeam(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const i=a.input;if(i?.confirm!==true||!key(i.requestId)||!int(i.expectedGeneration,0)||!int(i.expectedScheduleVersion,1)||!int(i.expectedRevision,0)||!["home","away"].includes(i.side))fail("invalid_pick_ban_team_action");
 const c=await context(db,a,now),access=await getSchedulingAccess(db,a.leagueId,a.discordUserId);
 if(!c.s||c.stale||c.m.schedule_version!==i.expectedScheduleVersion)fail("pick_ban_team_context_changed");
 const assignment=teamAccess(access,c,i.side);
 const old=await db.prepare("SELECT * FROM match_pick_ban_team_actions WHERE league_id=? AND request_id=?").bind(a.leagueId,i.requestId).first();
 if(old){
  if(old.match_id!==a.matchId||old.schedule_version!==i.expectedScheduleVersion||old.actor_tmid_number!==access.actorTmidNumber||old.expected_generation!==i.expectedGeneration||old.turn_index!==i.expectedRevision||old.side!==i.side||old.action!==i.action||old.map_key!==i.mapKey)fail("pick_ban_team_context_changed");
  return {event:action(old),replayed:true,providerWriteAllowed:false};
 }
 if(c.generation!==i.expectedGeneration||c.rows.some(r=>r.actor_tmid_number===access.actorTmidNumber&&r.side!==i.side))fail("pick_ban_team_context_changed");
 const next=applyPickBanDraftAction(c.draft,c.rows.map(action),{expectedRevision:i.expectedRevision,side:i.side,action:i.action,mapKey:i.mapKey},{now}),e=next.event;
 try{await db.prepare("INSERT INTO match_pick_ban_team_actions(league_id,match_id,schedule_version,turn_index,request_id,side,action,map_key,actor_tmid_number,assignment_id,expected_generation,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.matchId,c.m.schedule_version,e.turnIndex,i.requestId,e.side,e.action,e.mapKey,access.actorTmidNumber,assignment.assignmentId,i.expectedGeneration,e.at).run();}
 catch(error){if(String(error.message).includes("pick_ban_team_context_changed")||String(error.message).includes("UNIQUE constraint"))fail("pick_ban_team_context_changed");throw error;}
 return {event:e,replayed:false,providerWriteAllowed:false};
}

// Map selection is authoritative only after the independent team journal is
// complete and an explicit pre-match lock has been saved. Never fall back to
// round pool after an opted-in match is rescheduled or left incomplete.
export async function readMatchPickBanMapLock(db,{leagueId,matchId,scheduleVersion,seasonId,scheduledStartAt,homeTeamKey,awayTeamKey}){
 const a={leagueId,matchId};
 const current=await session(db,a,scheduleVersion);
 if(!current){
  const prior=await db.prepare("SELECT 1 AS found FROM match_pick_ban_team_sessions WHERE league_id=? AND match_id=? LIMIT 1").bind(leagueId,matchId).first();
  return prior?{status:"unresolved",issue:"pick_ban_schedule_changed"}:null;
 }
 const p=await getSeasonCompetitionPolicy(db,leagueId,seasonId,scheduledStartAt);
 if(current.season_id!==seasonId||current.home_team_key!==homeTeamKey||current.away_team_key!==awayTeamKey||p?.revision!==current.policy_revision)return {status:"unresolved",issue:"pick_ban_policy_changed"};
 const r=await db.prepare("SELECT * FROM match_pick_ban_map_locks WHERE league_id=? AND match_id=? AND schedule_version=?").bind(leagueId,matchId,scheduleVersion).first();
 if(!r)return {status:"unresolved",issue:"pick_ban_map_lock_required"};
 const actions=await events(db,a,scheduleVersion),state=replayPickBanDraft(JSON.parse(current.draft_json),actions.map(action),{now:r.recorded_at});
 const orderedMapUids=JSON.parse(r.map_uids_json);
 if(state.status!=="complete"||r.turn_count!==actions.length||JSON.stringify(state.orderedMapUids)!==JSON.stringify(orderedMapUids))return {status:"unresolved",issue:"pick_ban_lock_integrity_failure"};
 return {status:"locked",scheduleVersion,policyRevision:current.policy_revision,poolRevision:JSON.parse(current.draft_json).poolRevision,turnCount:r.turn_count,orderedMapUids,recordedAt:r.recorded_at};
}
export async function lockMatchPickBanMaps(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const i=a.input;
 if(i?.confirm!==true||!int(a.actorTmidNumber,1)||!int(i.expectedGeneration,0)||!int(i.expectedScheduleVersion,1)||!int(i.expectedRevision,0)||!Array.isArray(i.orderedMapUids)||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_pick_ban_map_lock");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
 const c=await context(db,a,now);
 if(!c.s||c.stale||c.generation!==i.expectedGeneration||c.m.schedule_version!==i.expectedScheduleVersion||c.state.status!=="complete"||c.rows.length!==i.expectedRevision||JSON.stringify(c.state.orderedMapUids)!==JSON.stringify(i.orderedMapUids))fail("pick_ban_map_lock_conflict");
 try{await db.prepare("INSERT INTO match_pick_ban_map_locks(league_id,match_id,schedule_version,turn_count,map_uids_json,expected_generation,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(a.leagueId,a.matchId,c.m.schedule_version,c.rows.length,JSON.stringify(i.orderedMapUids),i.expectedGeneration,a.actorTmidNumber,i.reason.trim(),now).run();}
 catch(e){if(String(e.message).includes("pick_ban_map_lock_conflict")||String(e.message).includes("UNIQUE constraint"))fail("pick_ban_map_lock_conflict");throw e;}
 return readMatchPickBanMapLock(db,{...a,scheduleVersion:c.m.schedule_version,seasonId:c.m.season_id,scheduledStartAt:c.m.scheduled_start_at,homeTeamKey:c.m.home_team_key,awayTeamKey:c.m.away_team_key});
}

export async function readMatchPickBanTeamAdmin(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const draft=await readMatchPickBanDraft(db,a,{now}),c=await context(db,a,now);
 if(draft.generation!==c.generation)fail("pick_ban_team_context_changed");
 const mapLock=await readMatchPickBanMapLock(db,{leagueId:a.leagueId,matchId:a.matchId,scheduleVersion:c.m.schedule_version,seasonId:c.m.season_id,scheduledStartAt:c.m.scheduled_start_at,homeTeamKey:c.m.home_team_key,awayTeamKey:c.m.away_team_key});
 if(c.generation!==await gen(db,a.leagueId))fail("pick_ban_team_context_changed");
 return {scheduleVersion:c.m.schedule_version,generation:c.generation,draft:draft.entry?.draft??null,draftStale:draft.stale,policyRevision:c.s?.policy_revision??(await getSeasonCompetitionPolicy(db,a.leagueId,c.m.season_id,c.m.scheduled_start_at))?.revision??null,
 teamSession:c.s?{positions:JSON.parse(c.s.positions_json),stale:c.stale,state:c.state,history:c.rows.map(r=>({...action(r),actorTmidNumber:r.actor_tmid_number,assignmentId:r.assignment_id,requestId:r.request_id}))}:null,mapLock,providerWriteAllowed:false};
}
