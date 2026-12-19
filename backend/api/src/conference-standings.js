// Conference views are a presentation of the canonical division standings.
// Cross-conference matches already count in that table; never recalculate
// outcomes, league points or tie-breaks from a subset of fixtures.
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(x);
export function projectConferenceStandings(standings,calendar){
 if(standings?.schema!=="zenith.standings.v1"||!Array.isArray(standings.rows))throw Error("invalid_conference_standings");
 const division=calendar?.config?.divisions?.find(d=>d.key===standings.division);
 const mapping=new Map(),groups=new Map(),issues=[];
 if(!division||!Number.isSafeInteger(calendar.revision)||calendar.revision<1){
  issues.push("conference_calendar_unconfigured");
 }else if(!Array.isArray(division.teams)||division.teams.some(t=>!key(t?.key)||!key(t?.conference))||
   new Set(division.teams.map(t=>t.key)).size!==division.teams.length){
  issues.push("conference_calendar_invalid");
 }else{
  for(const t of division.teams){mapping.set(t.key,t.conference);if(!groups.has(t.conference))groups.set(t.conference,[]);}
 }
 const rowKeys=new Set(standings.rows.map(r=>r.teamKey));
 if(mapping.size&&standings.rows.some(r=>!mapping.has(r.teamKey)))issues.push("conference_team_unassigned");
 // A regular-season table must cover all configured teams. Playoff tables
 // may intentionally omit franchises that did not qualify.
 if(standings.stage==="regular"&&[...mapping.keys()].some(k=>!rowKeys.has(k)))issues.push("conference_standings_team_missing");
 const ranked=standings.complete===true&&standings.ranked===true&&issues.length===0&&standings.rows.every(r=>Number.isSafeInteger(r.rank)&&r.rank>0);
 const unassigned=[];
 for(const r of standings.rows){
  const row={...r,divisionRank:r.rank??null,conferenceRank:null};
  const conference=mapping.get(r.teamKey);
  if(conference==null)unassigned.push(row);else groups.get(conference).push(row);
 }
 const conferences=[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([conference,rows])=>{
  if(ranked){
   rows.sort((a,b)=>a.divisionRank-b.divisionRank||a.teamKey.localeCompare(b.teamKey));
   for(let i=0;i<rows.length;i++)rows[i].conferenceRank=i>0&&rows[i-1].divisionRank===rows[i].divisionRank?rows[i-1].conferenceRank:i+1;
  }
  return {conference,rows};
 });
 return {schema:"zenith.conference-standings.v1",seasonId:standings.seasonId,division:standings.division,stage:standings.stage,
  calendarRevision:calendar?.revision??null,calendarSource:calendar?.source??null,ranked,issues,conferences,unassigned};
}

// Use the frozen regular schedule calendar when generated fixtures exist.
// Manual-only seasons use the latest explicit saved calendar, never inferred
// conference names or assignments. The returned revision/source is visible.
export async function readConferenceCalendar(db,{leagueId,seasonId,division}){
 if(![leagueId,seasonId,division].every(key))throw Error("invalid_conference_scope");
 const row=await db.prepare(`SELECT c.revision,c.config_json,
 CASE WHEN p.calendar_revision IS NULL THEN 'saved_calendar' ELSE 'published_fixture_calendar' END AS source
 FROM season_calendar_revisions c
 LEFT JOIN season_fixture_publications p ON p.league_id=c.league_id AND p.season_id=c.season_id AND p.division=?
 WHERE c.league_id=? AND c.season_id=? AND (p.calendar_revision IS NULL OR c.revision=p.calendar_revision)
 ORDER BY c.revision DESC LIMIT 1`).bind(division,leagueId,seasonId).first();
 return row?{revision:Number(row.revision),source:row.source,config:JSON.parse(row.config_json)}:null;
}
