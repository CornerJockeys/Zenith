import {assessSalaryCap} from "./roster-salary-cap.js";
const positive=x=>Number.isSafeInteger(x)&&x>0;
// An explicit basis selects salary week; roster and policy are match-effective.
export async function resolveMatchSalaryVerification(db,leagueId,match,competition){
 const {policy,roster}=competition;
 const rule=policy?.policy?.salaryCap?.divisions?.[match.division];
 if(!rule?.matchWeekBasis)return null;
 const asOf=match.scheduled_start_at;
 const base={schema:"zenith.match-salary-verification.v1",basis:rule.matchWeekBasis,policyRevision:policy.revision,rosterRevision:roster?.revision??null,asOf,calendarRevision:null,weekKey:null,snapshot:null,teams:[]};
 const unknown=issue=>({...base,status:"unknown",issues:[issue]});
 if(!positive(asOf)||!roster||roster.policyRevision!==policy.revision)return unknown("salary_match_roster_unconfirmed");
 if(!["fixture_week","scheduled_week"].includes(rule.matchWeekBasis))return unknown("salary_match_week_basis_unconfirmed");
 const teams=[match.home_team_key,match.away_team_key];
 if(teams.some(x=>typeof x!=="string"||!x)||new Set(teams).size!==2)return unknown("salary_match_roster_unconfirmed");
 const fixture=await db.prepare("SELECT m.fixture_publication_id,p.calendar_revision,p.created_at AS published_at FROM matches m LEFT JOIN season_fixture_publications p ON p.publication_id=m.fixture_publication_id AND p.league_id=m.league_id AND p.season_id=m.season_id AND p.division=m.division WHERE m.league_id=? AND m.match_id=?").bind(leagueId,match.match_id).first();
 if(!fixture||fixture.fixture_publication_id&&!positive(fixture.calendar_revision))return unknown("salary_match_calendar_unconfirmed");
 if(rule.matchWeekBasis==="fixture_week"&&!positive(fixture.calendar_revision))return unknown("salary_match_fixture_calendar_required");
 if(fixture.published_at!=null&&fixture.published_at>asOf)return unknown("salary_match_calendar_unconfirmed");
 const cal=positive(fixture.calendar_revision)?
  await db.prepare("SELECT revision,config_json,created_at FROM season_calendar_revisions WHERE league_id=? AND season_id=? AND revision=?").bind(leagueId,match.season_id,fixture.calendar_revision).first():
  await db.prepare("SELECT revision,config_json,created_at FROM season_calendar_revisions WHERE league_id=? AND season_id=? AND created_at<=? ORDER BY revision DESC LIMIT 1").bind(leagueId,match.season_id,asOf).first();
 if(!cal||cal.created_at>asOf)return unknown("salary_match_calendar_unconfirmed");
 const config=JSON.parse(cal.config_json);
 if(config.timeZone!=="America/New_York"||!Array.isArray(config.weeks))return unknown("salary_match_calendar_unconfirmed");
 const weeks=config.weeks.filter(w=>rule.matchWeekBasis==="fixture_week"?w.key===match.round_key:w.startsAt<=asOf&&asOf<w.endsAt);
 if(weeks.length!==1)return unknown("salary_match_week_unconfirmed");
 const week=weeks[0];
 if(typeof week.key!=="string"||!positive(week.startsAt)||!positive(week.endsAt)||week.endsAt<=week.startsAt)return unknown("salary_match_week_unconfirmed");
 base.calendarRevision=cal.revision;base.weekKey=week.key;
 const snap=await db.prepare("SELECT week_starts_at,week_ends_at,cutoff_at,created_at,entry_count FROM weekly_salary_snapshots WHERE league_id=? AND season_id=? AND calendar_revision=? AND week_key=?").bind(leagueId,match.season_id,cal.revision,week.key).first();
 if(!snap||snap.week_starts_at!==week.startsAt||snap.week_ends_at!==week.endsAt||snap.created_at>asOf||snap.cutoff_at>asOf)return unknown("salary_match_snapshot_unconfirmed");
 base.snapshot={weekStartsAt:snap.week_starts_at,weekEndsAt:snap.week_ends_at,cutoffAt:snap.cutoff_at,createdAt:snap.created_at,entryCount:snap.entry_count};
 for(const franchiseKey of teams){
  const group=roster.roster.groups.find(g=>g.division===match.division&&g.franchiseKey===franchiseKey);
  if(!group)return unknown("salary_match_roster_unconfirmed");
  const ids=[...group.players,...(group.substitutePlayers??[]),...(group.displacedPlayers??[])].map(p=>p.tmidNumber);
  const salaries=(await db.prepare("SELECT e.tmid_number AS tmidNumber,h.revision AS salaryRevision,h.salary_half_units AS salaryHalfUnits FROM weekly_salary_snapshot_entries e JOIN player_salary_history h ON h.league_id=e.league_id AND h.season_id=e.season_id AND h.tmid_number=e.tmid_number AND h.revision=e.salary_revision WHERE e.league_id=? AND e.season_id=? AND e.calendar_revision=? AND e.week_key=? AND e.tmid_number IN(SELECT value FROM json_each(?))").bind(leagueId,match.season_id,cal.revision,week.key,JSON.stringify(ids)).all()).results??[];
  base.teams.push({franchiseKey,...assessSalaryCap({rule,group,salaries})});
 }
 const status=base.teams.some(t=>t.status==="over_cap")?"over_cap":base.teams.some(t=>t.status!=="within_cap")?"unknown":"within_cap";
 return {...base,status,issues:status==="over_cap"?["salary_match_cap_exceeded"]:status==="unknown"?["salary_match_salary_unconfirmed"]:[]};
}
