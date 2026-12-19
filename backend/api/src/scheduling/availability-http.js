import {getPlayerIdentityByDiscord} from "../player-identity.js";
import {getSchedulingAccess,canActForFranchise} from "../franchise-access.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "../season-competition-policy.js";
import {normalizeAvailabilitySlots,summarizeRosterAvailability} from "./availability.js";

const nowSeconds=()=>Math.floor(Date.now()/1000);
const fail=(code,status)=>{throw Object.assign(Error(code),{status});};
const key=v=>typeof v==="string"&&v.length>0&&v.length<=100;
const revision=v=>Number.isSafeInteger(v)&&v>=0;
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const reportDTO=row=>row?{revision:Number(row.revision),slots:JSON.parse(row.slots_json),updatedAt:Number(row.updated_at)}:null;

async function loadCalendar(db,leagueId,seasonId,now){
 if(!key(seasonId))fail("season_selection_required",400);
 const row=await db.prepare(`SELECT c.revision,c.config_json FROM season_calendar_revisions c
 JOIN seasons s ON s.league_id=c.league_id AND s.season_id=c.season_id
 WHERE c.league_id=? AND c.season_id=? AND s.status='active'
 ORDER BY c.revision DESC LIMIT 1`).bind(leagueId,seasonId).first();
 if(!row)fail("availability_calendar_unavailable",409);
 const weeks=(JSON.parse(row.config_json).weeks??[]).filter(w=>
   ["regular","playoff"].includes(w.kind)&&Number.isSafeInteger(w.startsAt)&&
   Number.isSafeInteger(w.endsAt)&&w.endsAt>now&&w.endsAt>w.startsAt&&
   w.endsAt-w.startsAt<=31*86400&&w.startsAt%1800===0&&w.endsAt%1800===0)
   .map(w=>({weekKey:w.key,startsAt:w.startsAt,endsAt:w.endsAt,kind:w.kind}));
 return {calendarRevision:Number(row.revision),weeks};
}

async function readReport(db,args){
 return reportDTO(await db.prepare(`SELECT revision,slots_json,updated_at FROM player_week_availability
 WHERE league_id=? AND season_id=? AND calendar_revision=? AND week_key=? AND tmid_number=?`)
 .bind(...args).first());
}

async function playerAvailability(request,db,leagueId,userId,seasonId,weekKey,now){
 const identity=await getPlayerIdentityByDiscord(db,leagueId,userId);
 if(identity?.membershipStatus!=="active")fail("active_player_required",403);
 const calendar=await loadCalendar(db,leagueId,seasonId,now);
 if(request.method==="GET"&&!weekKey)return reply(calendar);
 const window=calendar.weeks.find(w=>w.weekKey===weekKey);
 if(!window)fail("availability_week_unavailable",409);
 const args=[leagueId,seasonId,calendar.calendarRevision,weekKey,identity.tmidNumber];
 const current=await readReport(db,args);
 const view=report=>({calendarRevision:calendar.calendarRevision,window,report});
 if(request.method==="GET")return reply(view(current));
 if(request.method!=="PUT")fail("method_not_allowed",405);
 let body;try{const raw=await request.text();if(raw.length>65536)fail("availability_payload_too_large",413);body=JSON.parse(raw);}catch(e){if(e.status)throw e;fail("invalid_json",400);}
 if(!revision(body?.expectedRevision)||body.calendarRevision!==calendar.calendarRevision)
   fail("availability_revision_conflict",409);
 if(body.expectedRevision!==(current?.revision??0))fail("availability_revision_conflict",409);
 let slots;try{slots=normalizeAvailabilitySlots(body.slots,window);}catch{fail("invalid_availability",400);}
 const json=JSON.stringify(slots);
 if(current&&JSON.stringify(current.slots)===json)return reply(view(current));
 // CAS on both calendar and report; identity is derived exclusively from auth.
 const result=await db.prepare(`INSERT INTO player_week_availability
 (league_id,season_id,calendar_revision,week_key,tmid_number,revision,slots_json,updated_at)
 SELECT ?,?,?,?,?,?,?,?
 WHERE EXISTS(SELECT 1 FROM seasons WHERE league_id=? AND season_id=? AND status='active')
 AND ?=(SELECT MAX(revision) FROM season_calendar_revisions WHERE league_id=? AND season_id=?)
 AND EXISTS(SELECT 1 FROM player_records WHERE league_id=? AND tmid_number=? AND discord_user_id=? AND membership_status='active')
 AND (?=0 OR EXISTS(SELECT 1 FROM player_week_availability WHERE league_id=? AND season_id=? AND calendar_revision=? AND week_key=? AND tmid_number=? AND revision=?))
 ON CONFLICT(league_id,season_id,calendar_revision,week_key,tmid_number)
 DO UPDATE SET revision=excluded.revision,slots_json=excluded.slots_json,updated_at=excluded.updated_at
 WHERE player_week_availability.revision=?`)
 .bind(...args,body.expectedRevision+1,json,now,leagueId,seasonId,calendar.calendarRevision,leagueId,seasonId,
 leagueId,identity.tmidNumber,userId,body.expectedRevision,...args,body.expectedRevision,body.expectedRevision).run();
 if(Number(result.meta?.changes)!==1)fail("availability_revision_conflict",409);
 return reply(view({revision:body.expectedRevision+1,slots,updatedAt:now}));
}

async function teamHeatmap(db,leagueId,userId,seasonId,weekKey,franchiseKey,division,now){
 if(!key(franchiseKey)||!key(seasonId))fail("availability_scope_required",400);
 const identity=await getPlayerIdentityByDiscord(db,leagueId,userId);
 if(identity?.membershipStatus!=="active")fail("active_player_required",403);
 const access=await getSchedulingAccess(db,leagueId,userId);
 const teamAssignments=access.franchiseAssignments.filter(a=>a.franchiseKey===franchiseKey);
 const franchiseWide=teamAssignments.some(a=>["gm","agm"].includes(a.position));
 if(!franchiseWide&&!teamAssignments.some(a=>a.position==="captain"&&a.captainSeasonId===seasonId&&a.captainDivision))fail("forbidden",403);
 if(!division&&!weekKey){
  const calendar=await loadCalendar(db,leagueId,seasonId,now);
  const policy=await getSeasonCompetitionPolicy(db,leagueId,seasonId,now);
  const divisions=(policy?.policy.divisions??[]).filter(d=>franchiseWide||teamAssignments.some(a=>a.position==="captain"&&a.captainSeasonId===seasonId&&a.captainDivision===d));
  return reply({...calendar,divisions});
 }
 if(!key(division))fail("availability_scope_required",400);
 const fixture={season_id:seasonId,division};
 const canEdit=canActForFranchise(access,franchiseKey,fixture);
 const canRead=canEdit||access.franchiseAssignments.some(a=>a.franchiseKey===franchiseKey&&a.position==="agm");
 if(!canRead)fail("forbidden",403);
 const calendar=await loadCalendar(db,leagueId,seasonId,now);
 const window=calendar.weeks.find(w=>w.weekKey===weekKey);
 if(!window)fail("availability_week_unavailable",409);
 const [policy,roster]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now)]);
 if(!policy?.policy.divisions.includes(division)||!roster||roster.policyRevision!==policy.revision)fail("availability_roster_unconfirmed",409);
 const group=roster.roster.groups.find(g=>g.franchiseKey===franchiseKey&&g.division===division);
 if(!group)fail("availability_roster_unconfirmed",409);
 // Current membership must agree with the canonical division roster revision.
 const active=(await db.prepare(`SELECT rm.membership_id,rm.tmid_number,p.tm_name,a.slots_json
 FROM season_roster_memberships rm JOIN player_records p ON p.league_id=rm.league_id AND p.tmid_number=rm.tmid_number
 LEFT JOIN player_week_availability a ON a.league_id=rm.league_id AND a.season_id=rm.season_id
 AND a.tmid_number=rm.tmid_number AND a.calendar_revision=? AND a.week_key=?
 WHERE rm.league_id=? AND rm.season_id=? AND rm.franchise_key=? AND rm.status='active'
 AND rm.role_key='player' AND rm.joined_at<=? AND (rm.left_at IS NULL OR rm.left_at>?) AND p.membership_status='active'`)
 .bind(calendar.calendarRevision,weekKey,leagueId,seasonId,franchiseKey,now,now).all()).results??[];
 const designated=new Map(group.players.map(p=>[p.membershipId,p.tmidNumber]));
 const members=active.filter(r=>designated.get(r.membership_id)===Number(r.tmid_number));
 const reports=members.filter(r=>r.slots_json!==null).map(r=>({tmidNumber:Number(r.tmid_number),slots:JSON.parse(r.slots_json)}));
 const summary=summarizeRosterAvailability(members.map(r=>Number(r.tmid_number)),reports,window);
 return reply({calendarRevision:calendar.calendarRevision,window,franchiseKey,division,
 rosterRevision:roster.revision,canConfirmTeamAvailability:canEdit,
 roster:members.map(r=>({tmidNumber:Number(r.tmid_number),name:r.tm_name})),...summary});
}

export async function handleAvailability(request,url,db,leagueId,userId,{now=nowSeconds()}={}){
 const seasonId=url.searchParams.get("seasonId"),weekKey=url.searchParams.get("weekKey");
 try{
  if(url.pathname.endsWith("/mine"))return await playerAvailability(request,db,leagueId,userId,seasonId,weekKey,now);
  if(request.method!=="GET")fail("method_not_allowed",405);
  return await teamHeatmap(db,leagueId,userId,seasonId,weekKey,url.searchParams.get("franchiseKey"),url.searchParams.get("division"),now);
 }catch(error){
  if(!error.status)throw error;
  return reply({error:error.message},error.status);
 }
}
