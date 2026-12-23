// Read-only, cumulative observations. No finalization or delivery authority.
const key=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(v);
const int=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>int(v)&&v>0;
const fail=code=>{throw Error(code)};
const encode=new TextEncoder(),MAX_ROWS=10000,MAX_BYTES=2000000;
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encode.encode(v))),b=>b.toString(16).padStart(2,"0")).join("");
const cell=v=>{
 if(v===null)return "";
 if(typeof v==="boolean")return v?"true":"false";
 if(typeof v==="number"&&Number.isFinite(v))return String(v);
 if(key(v))return v;
 fail("competitive_archive_unsafe_cell");
};
const sorted=rows=>rows.map(r=>r.map(cell).join(",")).sort();
const csv=(columns,rows)=>{
 if(rows.length>MAX_ROWS||rows.some(r=>r.length!==columns.length))fail("competitive_archive_size_or_shape");
 return [columns.join(","),...sorted(rows)].join("\r\n")+"\r\n";
};
const statFields=["matchesObserved","mapOccurrencesObserved","scoringRoundsObserved","playerRoundAppearances","reportedFinishes","reportedDnfs","reportedPoints","reportedRespawns","reportedFinishFraction","reportedDnfFraction","reportedPointsPerAppearance","reportedRespawnsPerAppearance"];
const standingFields=["rank","matches","matchWins","matchLosses","matchDraws","mapWins","mapLosses","mapDraws","mapDifferential","matchDifferential","leaguePoints","ncpForfeits","ncpReceived"];
const coverageFields=["finish","dnf","points","respawns"];
const snake=k=>k.replace(/[A-Z]/g,c=>"_"+c.toLowerCase());
const numeric=v=>v==null?null:typeof v==="number"&&Number.isFinite(v)?v:fail("competitive_archive_input_mismatch");
const flag=v=>v==null?null:typeof v==="boolean"?v:fail("competitive_archive_input_mismatch");
const statValues=r=>[...statFields.map(k=>numeric(r[k])),...coverageFields.map(k=>numeric(r.coverage?.[k]?.known))];
const statColumns=[...statFields.map(snake),...coverageFields.map(k=>k+"_known_samples")];
const scopeMatches=(r,s)=>r?.leagueId===s.leagueId&&r.seasonId===s.seasonId&&r.division===s.division&&r.stage===s.stage;
const validScope=s=>[s?.leagueId,s?.seasonId,s?.division].every(key)&&["regular","playoffs","event"].includes(s.stage);
const unique=(rows,fn)=>new Set(rows.map(fn)).size===rows.length;
async function bundle(meta,tables){
 const files={},entries=[];
 for(const [name,columns,rows] of tables){
  const value=csv(columns,rows);files[name]=value;
  entries.push({name,rows:rows.length,bytes:encode.encode(value).length,sha256:await hash(value)});
 }
 if(entries.reduce((n,r)=>n+r.bytes,0)>MAX_BYTES)fail("competitive_archive_size_or_shape");
 const manifest={...meta,status:"draft_unapproved",publicationAllowed:false,files:entries};
 files["manifest.json"]=JSON.stringify(manifest,null,2)+"\n";
 return {manifest,files,publicationAllowed:false};
}
// Per division/stage: source-complete is not equivalent to season-complete.
// Missing projections or unresolved event rows must not become empty tables.
export async function buildMatchStatisticsArchivePreview(s,snap,inputs,conferences=null){
 if(!validScope(s)||snap?.status!=="ready"||!key(snap.jobId)||!positive(snap.asOf)||!int(snap.generation)||!int(snap.throughEventId))fail("competitive_archive_projection_unavailable");
 const st=snap.data?.standings,stats=snap.data?.statistics;
 if(!scopeMatches(st,s)||!scopeMatches(stats,s)||st.schema!=="zenith.standings.v1"||stats.schema!=="zenith.competition-statistics.v1"||st.complete!==true||st.ranked!==true||stats.sourceCoverageComplete!==true||stats.quality!=="legacy_reported_unvalidated"||stats.validatedPerformance!==false)fail("competitive_archive_projection_incomplete");
 if(!Array.isArray(inputs)||inputs.length>200||!unique(inputs,x=>x.eventId)||!unique(inputs,x=>x.matchId)||inputs.length!==st.eventsCounted||inputs.length!==stats.eventsCounted+stats.ncpExcluded)fail("competitive_archive_input_mismatch");
 const outcomes=[],rounds=[],maps=[];
 if(inputs.filter(x=>x.outcome?.sourceKind==="publication").length!==stats.eventsCounted||inputs.filter(x=>x.outcome?.sourceKind==="ncp").length!==stats.ncpExcluded)fail("competitive_archive_input_mismatch");
 for(const {eventId,matchId,outcome:o,statistics:i} of inputs){
  if(!positive(eventId)||eventId>snap.throughEventId||!key(matchId)||!scopeMatches(o,s)||!scopeMatches(i,s)||o.schema!=="zenith.competition-outcome.v1"||i.schema!=="zenith.competition-statistics-input.v1"||o.eventId!==eventId||i.eventId!==eventId||o.matchId!==matchId||i.matchId!==matchId||!key(o.sourceId)||o.sourceId!==i.sourceId||o.sourceKind!==i.sourceKind||o.homeTeamKey!==i.homeTeamKey||o.awayTeamKey!==i.awayTeamKey||o.status!=="resolved"||!["home","away","draw"].includes(o.matchOutcome)||!Array.isArray(i.rows)||!Array.isArray(o.maps))fail("competitive_archive_input_mismatch");
  if(o.sourceKind==="ncp"){
   if(i.status!=="not_applicable"||i.rows.length||o.maps.length||o.mapWins!==null)fail("competitive_archive_input_mismatch");
  }else if(o.sourceKind==="publication"){
   if(i.status!=="reported"||!i.rows.length||!o.maps.length||!unique(i.rows,r=>JSON.stringify([r.mapIndex,r.roundIndex,r.tmidNumber])))fail("competitive_archive_input_mismatch");
  }else fail("competitive_archive_input_mismatch");
  outcomes.push([eventId,matchId,o.roundKey,o.homeTeamKey,o.awayTeamKey,o.sourceKind,o.matchOutcome,o.mapWins?.home??null,o.mapWins?.away??null,o.mapWins?.draw??null]);
  for(const m of o.maps)maps.push([eventId,matchId,m.mapIndex,m.uid,m.homeScore,m.awayScore,m.outcome]);
  for(const r of i.rows){
   if(!positive(r.tmidNumber)||!int(r.mapIndex)||!int(r.roundIndex)||!key(r.mapUid)||![o.homeTeamKey,o.awayTeamKey].includes(r.franchiseKey)||!o.maps.some(m=>m.mapIndex===r.mapIndex&&m.uid===r.mapUid))fail("competitive_archive_input_mismatch");
   rounds.push([eventId,matchId,r.mapIndex,r.mapUid,r.roundIndex,r.tmidNumber,r.franchiseKey,flag(r.reportedFinished),flag(r.reportedDnf),numeric(r.reportedPoints),numeric(r.reportedRespawns)]);
   if(rounds.length>MAX_ROWS)fail("competitive_archive_size_or_shape");
  }
 }
 const aggregate=(rows,kind)=>{
  if(!Array.isArray(rows)||!unique(rows,r=>JSON.stringify(r.key)))fail("competitive_archive_input_mismatch");
  return rows.map(r=>{const ids=Array.isArray(r.key)?r.key:[r.key];if(ids.length!==kind.length||ids.some((v,j)=>kind[j]==="tmid_number"?!positive(v):!key(v)))fail("competitive_archive_input_mismatch");return [...ids,...statValues(r)];});
 };
 if(!Array.isArray(st.rows)||!unique(st.rows,r=>r.teamKey))fail("competitive_archive_input_mismatch");
 const tables=[
  ["matches.csv",["event_id","match_id","round_key","home_team_key","away_team_key","source_kind","match_outcome","home_map_wins","away_map_wins","map_draws"],outcomes],
  ["match_maps.csv",["event_id","match_id","map_index","map_uid","reported_home_score","reported_away_score","map_outcome"],maps],
  ["match_round_players.csv",["event_id","match_id","map_index","map_uid","round_index","tmid_number","team_key","reported_finished","reported_dnf","reported_points","reported_respawns"],rounds],
  ["standings.csv",["team_key",...standingFields.map(snake)],st.rows.map(r=>[r.teamKey,...standingFields.map(k=>numeric(r[k]))])]
 ];
 for(const [name,rows,kind] of [
  ["players",stats.players,["tmid_number"]],["teams",stats.teams,["team_key"]],["player_teams",stats.playerFranchises,["tmid_number","team_key"]],["player_maps",stats.playerMaps,["tmid_number","map_uid"]],["team_maps",stats.teamMaps,["team_key","map_uid"]]
 ])tables.push([name+".csv",[...kind,...statColumns],aggregate(rows,kind)]);
 const conferenceReady=conferences?.ranked===true&&positive(conferences.calendarRevision)&&conferences.seasonId===s.seasonId&&conferences.division===s.division&&conferences.stage===s.stage;
 if(conferenceReady)tables.push(["conference_standings.csv",["conference","team_key","conference_rank","division_rank"],conferences.conferences.flatMap(g=>g.rows.map(r=>[g.conference,r.teamKey,r.conferenceRank,r.divisionRank]))]);
 return bundle({schema:"zenith.match-statistics-archive-preview.v1",leagueId:s.leagueId,seasonId:s.seasonId,division:s.division,stage:s.stage,projection:{jobId:snap.jobId,generation:snap.generation,throughEventId:snap.throughEventId,asOf:snap.asOf},quality:stats.quality,validatedPerformance:false,sourceCoverageComplete:true,seasonCoverageComplete:false,conferenceCoverage:conferenceReady?"ranked":"unavailable",conferenceCalendarRevision:conferenceReady?conferences.calendarRevision:null},tables);
}
export async function buildReviewedScrimArchivePreview(s,sources){
 if(![s?.leagueId,s?.seasonId].every(key)||!positive(s.asOf)||!Array.isArray(sources)||sources.length>500||!unique(sources,r=>r.scrim_id))fail("competitive_archive_scrim_scope");
 const rows=[];
 for(const r of sources){
  if(!key(r.scrim_id)||!key(r.queue_key)||!positive(r.closed_at)||r.closed_at>s.asOf||!positive(r.evidence_revision)||!int(r.review_revision)||typeof r.result_sha256!=="string"||!/^[a-f0-9]{64}$/.test(r.result_sha256)||typeof r.players_json!=="string"||r.players_json.length>25000)fail("competitive_archive_scrim_cache_unavailable");
  const players=JSON.parse(r.players_json);
  if(!Array.isArray(players)||players.length!==4||!unique(players,p=>p.tmidNumber))fail("competitive_archive_scrim_cache_invalid");
  for(const p of players){
   if(!positive(p.tmidNumber)||![p.points,p.finishes,p.dnfs,p.maps].every(int)||!["win","loss","draw"].includes(p.outcome))fail("competitive_archive_scrim_cache_invalid");
   rows.push([r.scrim_id,r.queue_key,r.closed_at,r.evidence_revision,r.review_revision,r.result_sha256,p.tmidNumber,p.points,p.finishes,p.dnfs,p.maps,p.outcome]);
  }
 }
 return bundle({schema:"zenith.reviewed-scrim-archive-preview.v1",leagueId:s.leagueId,seasonId:s.seasonId,asOf:s.asOf,scope:"reviewed_competitive_cache_only",reviewedScrims:sources.length,divisionClassification:"not_recorded",scoringVerified:false,competitiveCreditAllowed:false,seasonCoverageComplete:false},[["reviewed_scrim_players.csv",["scrim_id","queue_key","closed_at","evidence_revision","review_revision","result_sha256","tmid_number","reported_points","finishes","dnfs","maps","outcome"],rows]]);
}
const same=(a,b)=>b?.status==="ready"&&a.jobId===b.jobId&&a.generation===b.generation&&a.throughEventId===b.throughEventId&&a.asOf===b.asOf;
export async function readMatchStatisticsArchivePreview(db,s,{projection,calendar}={}){
 if(!validScope(s))fail("competitive_archive_projection_unavailable");
 projection??=(await import("./competition-projections.js")).readCompetitionProjection;
 const api=await import("./conference-standings.js");
 calendar??=api.readConferenceCalendar;
 const snap=await projection(db,s);
 if(snap?.status!=="ready")fail("competitive_archive_projection_unavailable");
 // Cap aggregate JSON size before retrieving full documents; scope to exact job.
 const meta=await db.prepare("SELECT count(*) AS n,COALESCE(sum(length(outcome_json)+length(statistics_json)),0) AS bytes FROM competition_projection_inputs WHERE job_id=?").bind(snap.jobId).first();
 if(meta.n>200||meta.bytes>MAX_BYTES)fail("competitive_archive_size_or_shape");
 const rows=(await db.prepare(`SELECT e.event_id,e.match_id,i.outcome_json,i.statistics_json FROM competition_projection_inputs i JOIN league_competition_events e ON e.event_id=i.event_id
 WHERE i.job_id=? AND e.league_id=? AND e.season_id=? AND e.fixture_division=? AND e.stage=? AND e.scope_origin='at_source' ORDER BY e.event_id LIMIT 201`).bind(snap.jobId,s.leagueId,s.seasonId,s.division,s.stage).all()).results??[];
 if(rows.length!==meta.n)fail("competitive_archive_input_mismatch");
 const c=await calendar(db,s),conference=api.projectConferenceStandings(snap.data.standings,c);
 const result=await buildMatchStatisticsArchivePreview(s,snap,rows.map(r=>({eventId:r.event_id,matchId:r.match_id,outcome:JSON.parse(r.outcome_json),statistics:JSON.parse(r.statistics_json)})),conference);
 if(!same(snap,await projection(db,s))||JSON.stringify(c)!==JSON.stringify(await calendar(db,s)))fail("competitive_archive_source_changed");
 return result;
}
export async function readReviewedScrimArchivePreview(db,s){
 if(![s?.leagueId,s?.seasonId].every(key)||!positive(s.asOf))fail("competitive_archive_scrim_scope");
 // asOf is the capture time, not historical reconstruction; cache rows may
 // reflect corrections after a past cutoff. Do not pretend otherwise.
 const clock=Math.floor(Date.now()/1000);
 if(s.asOf>clock||s.asOf<clock-60)fail("competitive_archive_scrim_scope");
 const rows=(await db.prepare(`SELECT s.scrim_id,s.queue_key,s.closed_at,s.evidence_revision,s.review_revision,s.result_sha256,
 CASE WHEN length(c.players_json)<=25000 THEN c.players_json ELSE NULL END AS players_json
 FROM current_scrim_statistics_sources s LEFT JOIN scrim_statistics_cache c ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id AND c.result_sha256=s.result_sha256 AND c.evidence_revision=s.evidence_revision AND c.review_revision=s.review_revision
 WHERE s.league_id=? AND s.season_id=? AND s.policy='competitive' AND s.closed_at<=? ORDER BY s.scrim_id LIMIT 501`).bind(s.leagueId,s.seasonId,s.asOf).all()).results??[];
 return buildReviewedScrimArchivePreview(s,rows);
}
