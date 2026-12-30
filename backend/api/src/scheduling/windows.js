import {easternMidnight} from "./season-structure.js";

function windowOf(w){
 if(!w)return null;
 return {startsAt:Number(w.startsAt),endsAt:Number(w.endsAt),deadlineAt:Number(w.deadlineAt)};
}
export function schedulingByeNotice(match,calendar,effective,now){
 if(match.stage!=="regular"||!effective||now>=effective.startsAt)return null;
 const current=calendar?.weeks?.find(w=>w.startsAt<=now&&now<w.endsAt);
 if(!current)return null;
 const division=calendar.divisions?.find(d=>d.key===match.division);
 const quota=division?.weeklyQuotas?.[current.key];
 const teams=[match.home_team_key,match.away_team_key].filter(t=>t&&quota&&(Object.hasOwn(quota.overrides??{},t)?quota.overrides[t]:quota.default)===0);
 if(current.kind!=="bye"&&!teams.length)return null;
 return {currentWeek:current.key,upcomingWeek:match.round_key,teamByes:teams,leagueBye:current.kind==="bye"};
}
export function schedulingWindow(match,calendar,postponement,now=Math.floor(Date.now()/1000)){
 const original=match.stage==="regular"?windowOf(calendar?.weeks?.find(w=>w.key===match.round_key&&w.kind==="regular")):null;
 const effective=postponement?{startsAt:Number(postponement.window_starts_at),endsAt:Number(postponement.window_ends_at),deadlineAt:Number(postponement.deadline_at)}:original;
 const start=match.scheduled_start_at==null?null:Number(match.scheduled_start_at);
 const terminal=["played","cancelled"].includes(match.status)||!!match.outcome_type;
 const state=terminal?"resolved":start!==null?(effective&&(start<effective.startsAt||start>=effective.endsAt)?"scheduled_outside_window":"scheduled"):!effective?"not_configured":now>=effective.deadlineAt?"overdue":"awaiting_schedule";
 return {originalCompetitiveWeek:match.round_key,calendarRevision:calendar?.revision??0,original,effective,postponed:!!postponement,postponedAt:postponement?Number(postponement.created_at):null,state,byeNotice:schedulingByeNotice(match,calendar,effective,now)};
}
export async function loadSchedulingWindows(db,leagueId,seasonId=null){
 const filter=seasonId?" AND c.season_id=?":"";
 const rows=await db.prepare("SELECT c.season_id,c.revision,c.config_json FROM season_calendar_revisions c WHERE c.league_id=?"+filter+" AND c.revision=(SELECT MAX(r.revision) FROM season_calendar_revisions r WHERE r.league_id=c.league_id AND r.season_id=c.season_id)").bind(...(seasonId?[leagueId,seasonId]:[leagueId])).all();
 const calendars=new Map((rows.results??[]).map(r=>[r.season_id,{...JSON.parse(r.config_json),revision:Number(r.revision)}]));
 const post=await db.prepare("SELECT p.* FROM match_schedule_postponements p JOIN matches m ON m.league_id=p.league_id AND m.match_id=p.match_id WHERE p.league_id=?"+(seasonId?" AND m.season_id=?":"")+" AND p.schedule_version=(SELECT MAX(q.schedule_version) FROM match_schedule_postponements q WHERE q.league_id=p.league_id AND q.match_id=p.match_id)").bind(...(seasonId?[leagueId,seasonId]:[leagueId])).all();
 return {calendars,postponements:new Map((post.results??[]).map(p=>[p.match_id,p]))};
}
export async function getMatchSchedulingWindow(db,leagueId,match,now){
 const loaded=await loadSchedulingWindows(db,leagueId,match.season_id);
 return schedulingWindow(match,loaded.calendars.get(match.season_id),loaded.postponements.get(match.match_id),now);
}
export function normalizePostponement(input,now){
 if(input?.confirm!==true||!Number.isSafeInteger(input.expectedScheduleVersion)||input.expectedScheduleVersion<0)throw Error("postponement_confirmation_required");
 const reason=typeof input.reason==="string"?input.reason.trim():"";
 if(!reason||reason.length>500)throw Error("postponement_reason_required");
 const startsAt=easternMidnight(input.startDate),endsAt=easternMidnight(input.endDate),deadlineAt=easternMidnight(input.deadlineDate??input.endDate);
 if(endsAt<=startsAt||endsAt-startsAt>32*86400||deadlineAt<=now||deadlineAt>endsAt||endsAt<=now)throw Error("invalid_postponement_window");
 return {startsAt,endsAt,deadlineAt,reason,expectedScheduleVersion:input.expectedScheduleVersion};
}
export function withinSchedulingWindow(window,start){
 return !window.effective||(start>=window.effective.startsAt&&start<window.effective.endsAt);
}
