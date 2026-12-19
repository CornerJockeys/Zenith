import {getSchedulingAccess,canActForFranchise} from "../franchise-access.js";
import {getPlayerIdentityByDiscord} from "../player-identity.js";
import {getMatchSchedulingWindow} from "./windows.js";
import {findCommonTeamStarts,normalizeAvailabilitySlots} from "./availability.js";

const fail=(code,status=409)=>{throw Object.assign(Error(code),{status});};
const reply=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
export const availabilityEnabled=env=>String(env.ZENITH_AVAILABILITY_ENABLED)==="true";

// Only use trusted SQL expressions for actor/team; all caller data is bound.
// Used inside the same transaction as the write, not merely at request start.
export function currentTeamAuthoritySql(actor,team){
 return `EXISTS(SELECT 1 FROM franchise_staff_assignments f JOIN player_records pr ON pr.league_id=f.league_id AND pr.tmid_number=f.tmid_number
 WHERE f.league_id=matches.league_id AND f.tmid_number=${actor} AND f.franchise_key=${team}
 AND pr.membership_status='active' AND f.status='active' AND f.starts_at<=? AND (f.ends_at IS NULL OR f.ends_at>?)
 AND (f.position='gm' OR (f.position='captain' AND f.captain_season_id=matches.season_id AND f.captain_division=matches.division)))`;
}
function currentRevisionSql(team,calendar){
 return `(SELECT MAX(a.revision) FROM match_team_availability a WHERE a.league_id=matches.league_id
 AND a.match_id=matches.match_id AND a.schedule_version=matches.schedule_version AND a.calendar_revision=${calendar} AND a.team_key=${team})`;
}
export function availabilityRevisionGuard(calendar,home,away){
 return `${currentRevisionSql("matches.home_team_key",calendar)}=${home} AND ${currentRevisionSql("matches.away_team_key",calendar)}=${away}`;
}

export async function readFixtureAvailability(db,leagueId,match,window,now){
 const effective=window.effective;
 if(!effective||window.calendarRevision<1||effective.endsAt<=now||!match.division||
    !["unscheduled","proposal_open"].includes(match.status)||match.scheduled_start_at!=null)
   fail("availability_fixture_unavailable");
 const rows=(await db.prepare(`SELECT a.* FROM match_team_availability a
 WHERE a.league_id=? AND a.match_id=? AND a.schedule_version=? AND a.calendar_revision=?
 AND a.revision=(SELECT MAX(b.revision) FROM match_team_availability b
 WHERE b.league_id=a.league_id AND b.match_id=a.match_id AND b.schedule_version=a.schedule_version AND b.calendar_revision=a.calendar_revision AND b.team_key=a.team_key)`)
 .bind(leagueId,match.match_id,Number(match.schedule_version),window.calendarRevision).all()).results??[];
 const get=team=>{
  const row=rows.find(r=>r.team_key===team);
  if(!row)return null;
  if(row.window_starts_at!==effective.startsAt||row.window_ends_at!==effective.endsAt)fail("availability_window_changed");
  return {revision:Number(row.revision),slots:JSON.parse(row.slots_json),submittedAt:Number(row.submitted_at),actorTmidNumber:Number(row.actor_tmid_number)};
 };
 const home=get(match.home_team_key),away=get(match.away_team_key);
 let overlap;
 try{overlap=findCommonTeamStarts({homeSlots:home?.slots,awaySlots:away?.slots,window:effective,earliestStartAt:now+1});}
 catch{fail("availability_window_unavailable");}
 return {home,away,overlap,calendarRevision:window.calendarRevision,scheduleVersion:Number(match.schedule_version),window:effective};
}
export function overlapReference(state,startAt,expected){
 if(!state.home||!state.away||!state.overlap.starts.includes(startAt)||
    expected?.calendarRevision!==state.calendarRevision||
    expected?.scheduleVersion!==state.scheduleVersion||
    expected?.homeRevision!==state.home.revision||expected?.awayRevision!==state.away.revision)
  fail("availability_overlap_stale");
 return {calendarRevision:state.calendarRevision,homeRevision:state.home.revision,awayRevision:state.away.revision};
}

export async function handleFixtureAvailability(request,url,db,leagueId,userId,matchId,{now=Math.floor(Date.now()/1000)}={}){
 try{
  if(!["GET","PUT"].includes(request.method))fail("method_not_allowed",405);
  const teamKey=url.searchParams.get("teamKey");
  const match=await db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  if(!match||![match.home_team_key,match.away_team_key].includes(teamKey))fail("availability_fixture_not_found",404);
  const identity=await getPlayerIdentityByDiscord(db,leagueId,userId);
  if(identity?.membershipStatus!=="active")fail("active_player_required",403);
  const access=await getSchedulingAccess(db,leagueId,userId);
  const canWrite=canActForFranchise(access,teamKey,match);
  if(!canWrite&&!access.franchiseAssignments.some(a=>a.franchiseKey===teamKey&&a.position==="agm"))fail("forbidden",403);
  if(await db.prepare("SELECT 1 FROM match_outcome_events WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first())fail("availability_fixture_unavailable");
  const window=await getMatchSchedulingWindow(db,leagueId,match,now);
  let state=await readFixtureAvailability(db,leagueId,match,window,now);
  const isHome=teamKey===match.home_team_key;
  let own=isHome?state.home:state.away;
  const view=()=>({matchId,teamKey,canSubmit:canWrite,window:state.window,calendarRevision:state.calendarRevision,
    scheduleVersion:state.scheduleVersion,own:isHome?state.home:state.away,
    opponentSubmitted:!!(isHome?state.away:state.home),homeRevision:state.home?.revision??0,
    awayRevision:state.away?.revision??0,overlap:state.overlap});
  if(request.method==="GET")return reply(view());
  if(!canWrite)fail("forbidden",403);
  let body;try{const raw=await request.text();if(raw.length>65536)fail("availability_payload_too_large",413);body=JSON.parse(raw);}catch(e){if(e.status)throw e;fail("invalid_json",400);}
  if(body?.confirm!==true)fail("team_availability_confirmation_required",400);
  if(body.scheduleVersion!==state.scheduleVersion||body.calendarRevision!==state.calendarRevision||body.expectedRevision!==(own?.revision??0))fail("availability_revision_conflict");
  let slots;try{slots=normalizeAvailabilitySlots(body.slots,state.window);}catch{fail("invalid_availability",400);}
  const json=JSON.stringify(slots);
  if(own&&JSON.stringify(own.slots)===json)return reply(view());
  const insert=db.prepare(`INSERT INTO match_team_availability
  (league_id,match_id,schedule_version,calendar_revision,team_key,revision,window_starts_at,window_ends_at,slots_json,actor_tmid_number,submitted_at)
  SELECT matches.league_id,matches.match_id,matches.schedule_version,?,?,?,?,?,?,?,? FROM matches
  WHERE matches.league_id=? AND matches.match_id=? AND matches.schedule_version=?
  AND matches.status IN ('unscheduled','proposal_open') AND matches.scheduled_start_at IS NULL
  AND ? IN(matches.home_team_key,matches.away_team_key)
  AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=matches.league_id AND o.match_id=matches.match_id)
  AND EXISTS(SELECT 1 FROM seasons s WHERE s.league_id=matches.league_id AND s.season_id=matches.season_id AND s.status='active')
  AND ?=(SELECT MAX(revision) FROM season_calendar_revisions c WHERE c.league_id=matches.league_id AND c.season_id=matches.season_id)
  AND COALESCE(${currentRevisionSql("?","?")},0)=?
  AND ${currentTeamAuthoritySql("?","?")}`)
  .bind(state.calendarRevision,teamKey,body.expectedRevision+1,state.window.startsAt,state.window.endsAt,json,identity.tmidNumber,now,
    leagueId,matchId,state.scheduleVersion,teamKey,state.calendarRevision,state.calendarRevision,teamKey,body.expectedRevision,
    identity.tmidNumber,teamKey,now,now);
  // Retire obsolete linked offers in the same transaction as a changed report.
  // A racing submit cannot retire an offer based on the latest revision.
  const retire=db.prepare(`UPDATE match_schedule_proposals SET status='superseded',resolved_at=?,resolved_by_tmid_number=?,resolution_note='Team availability changed'
    WHERE league_id=? AND match_id=? AND base_schedule_version=? AND availability_calendar_revision=? AND status='open'
    AND ${isHome?"availability_home_revision":"availability_away_revision"}<?
    AND EXISTS(SELECT 1 FROM match_team_availability a WHERE a.league_id=? AND a.match_id=? AND a.schedule_version=? AND a.calendar_revision=? AND a.team_key=? AND a.revision=? AND a.actor_tmid_number=? AND a.submitted_at=?)`)
    .bind(now,identity.tmidNumber,leagueId,matchId,state.scheduleVersion,state.calendarRevision,body.expectedRevision+1,
      leagueId,matchId,state.scheduleVersion,state.calendarRevision,teamKey,body.expectedRevision+1,identity.tmidNumber,now);
  const [result]=await db.batch([insert,retire]);
  if(Number(result.meta?.changes)!==1)fail("availability_revision_conflict");
  state=await readFixtureAvailability(db,leagueId,match,window,now);
  return reply(view());
 }catch(error){if(!error.status)throw error;return reply({error:error.message},error.status);}
}
