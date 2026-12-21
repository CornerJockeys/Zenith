// EOS staging. No caller-supplied source is authoritative and no writes are enabled.
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=x=>{throw Error(x)};
const rating=x=>int(x,0,2000);
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
export function normalizeSeasonSettlementPolicy(p){
 const fields=['method','scrimWeightBps','minimumScrims','minimumMatches','singleStream'];
 if(!exact(p,fields)||p.method!=='balanced_season_streams_v1'||!int(p.scrimWeightBps,1,9999)||!int(p.minimumScrims,1,1000000)||!int(p.minimumMatches,1,1000000)||!['review','available'].includes(p.singleStream))fail('invalid_season_settlement_policy');
 return Object.fromEntries(fields.map(k=>[k,p[k]]));
}
const validStream=(s,opening)=>exact(s,['rating','samples'])&&rating(s.rating)&&int(s.samples,0)&& (s.samples!==0||s.rating===opening);
// Explicit coverage means the caller asserts complete, reconciled inputs for
// calibration. A successful preview is NOT a staff approval or authoritative record.
export function previewSeasonSettlement(input){
 const {leagueId,seasonId,cutoffAt,players,coverage}=input??{};
 if(!key(leagueId)||!key(seasonId)||!int(cutoffAt,1)||!Array.isArray(players)||!players.length||players.length>10000||
 !exact(coverage,['scrims','matches'])||![coverage.scrims,coverage.matches].every(v=>['complete','missing','stale'].includes(v)))fail('invalid_season_settlement_input');
 const policy=normalizeSeasonSettlementPolicy(input.policy),ids=new Set();
 const blockers=[];
 if(coverage.scrims!=='complete')blockers.push('scrim_history_'+coverage.scrims);
 if(coverage.matches!=='complete')blockers.push('match_history_'+coverage.matches);
 for(const p of players){
  if(!exact(p,['tmidNumber','openingRating','scrims','matches'])||!int(p.tmidNumber,1)||ids.has(p.tmidNumber)||!rating(p.openingRating)||p.openingRating%5!==0||
  (p.scrims!==null&&!validStream(p.scrims,p.openingRating))||(p.matches!==null&&!validStream(p.matches,p.openingRating)))fail('invalid_season_settlement_player');
  if(coverage.scrims==='complete'&&p.scrims===null||coverage.matches==='complete'&&p.matches===null)fail('season_settlement_coverage_mismatch');
  ids.add(p.tmidNumber);
 }
 const rows=[...players].sort((a,b)=>a.tmidNumber-b.tmidNumber).map(p=>{
  const base={tmidNumber:p.tmidNumber,openingRating:p.openingRating,scrimRating:p.scrims?.rating??null,scrimsPlayed:p.scrims?.samples??null,matchRating:p.matches?.rating??null,matchesPlayed:p.matches?.samples??null};
  const unresolved=reason=>({...base,status:'review',reason,closingRating:null,closingSalaryHalfUnits:null,rollover:null});
  if(blockers.length)return unresolved('history_not_reconciled');
  const s=p.scrims,m=p.matches;
  if(s.samples>0&&s.samples<policy.minimumScrims||m.samples>0&&m.samples<policy.minimumMatches)return unresolved('insufficient_samples');
  if((s.samples===0)!==(m.samples===0)&&policy.singleStream==='review')return unresolved('single_stream_requires_review');
  let raw,method;
  if(!s.samples&&!m.samples){raw=p.openingRating;method='no_activity_preserve_opening';}
  else if(!s.samples||!m.samples){raw=s.samples?s.rating:m.rating;method='single_available_stream';}
  else{raw=(s.rating*policy.scrimWeightBps+m.rating*(10000-policy.scrimWeightBps))/10000;method='weighted_streams';}
  // Integer half salary units; never round each stream before blending.
  const closingSalaryHalfUnits=Math.round(raw/5),closingRating=closingSalaryHalfUnits*5;
  return {...base,status:'candidate',reason:method,closingRating,closingSalaryHalfUnits,rollover:{openingRating:closingRating,openingSalaryHalfUnits:closingSalaryHalfUnits,scrimRating:closingRating,matchRating:closingRating,scrimsPlayed:0,matchesPlayed:0,provisional:true}};
 });
 return {schema:'zenith.season-settlement-preview.v1',leagueId,seasonId,cutoffAt,policy,coverage:{scrims:coverage.scrims,matches:coverage.matches},status:blockers.length||rows.some(r=>r.status==='review')?'review':'calculated',blockers,rows,officialSalaryChanged:false,competitiveCreditAllowed:false,finalizationAvailable:false};
}
// Live readiness is intentionally conservative. Both rating streams are locked;
// metadata agreement or zero observed events cannot prove complete history.
// Aggregate counts, one statement, no player identities or caller-supplied facts.
export async function readSeasonSettlementReadiness(db,a,{now=Math.floor(Date.now()/1000)}={}){
 if(!key(a?.leagueId)||!key(a?.seasonId)||!int(a?.actorTmidNumber,1)||!int(now,1))fail('invalid_season_settlement_input');
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail('league_admin_required');
 const s=await db.prepare(`SELECT z.status,z.starts_at,z.ends_at,
 (SELECT count(*) FROM season_rating_seeds r WHERE r.league_id=z.league_id AND r.season_id=z.season_id) AS seeds,
 (SELECT count(*) FROM season_registrations r WHERE r.league_id=z.league_id AND r.season_id=z.season_id AND r.status='active' AND NOT EXISTS(SELECT 1 FROM season_rating_seeds x WHERE x.league_id=r.league_id AND x.season_id=r.season_id AND x.tmid_number=r.tmid_number)) AS registrations_without_seed,
 (SELECT count(*) FROM season_rating_opening_policies r WHERE r.league_id=z.league_id AND r.season_id=z.season_id) AS opening_policies,
 (SELECT count(*) FROM matches m WHERE m.league_id=z.league_id AND m.season_id=z.season_id AND m.status<>'cancelled') AS matches_total,
 (SELECT count(*) FROM matches m WHERE m.league_id=z.league_id AND m.season_id=z.season_id AND m.status<>'cancelled' AND NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)) AS matches_without_event,
 (SELECT count(*) FROM scrim_intake_sessions r WHERE r.league_id=z.league_id AND r.season_id=z.season_id AND r.policy='competitive' AND r.status<>'cancelled') AS scrims_total,
 (SELECT count(*) FROM scrim_intake_sessions r WHERE r.league_id=z.league_id AND r.season_id=z.season_id AND r.policy='competitive' AND r.status<>'cancelled' AND NOT EXISTS(SELECT 1 FROM season_ffa_rating_applications x WHERE x.league_id=r.league_id AND x.scrim_id=r.scrim_id AND x.season_id=r.season_id)) AS scrims_without_rating,
 (SELECT count(*) FROM current_competition_correction_holds h WHERE h.league_id=z.league_id AND h.season_id=z.season_id) AS correction_holds,
 (SELECT count(*) FROM stale_season_ffa_rating h WHERE h.league_id=z.league_id AND h.season_id=z.season_id) AS stale_scrim_history,
 (SELECT count(*) FROM stale_season_match_rating h WHERE h.league_id=z.league_id AND h.season_id=z.season_id) AS stale_match_history,
 (SELECT count(*) FROM season_match_rating_policies p WHERE p.league_id=z.league_id AND p.season_id=z.season_id AND p.recorded_at<z.ends_at) AS match_policies,
 (SELECT json_group_object(coverage_status,n) FROM (SELECT coverage_status,count(*) AS n FROM season_settlement_match_coverage c WHERE c.league_id=z.league_id AND c.season_id=z.season_id GROUP BY coverage_status)) AS match_coverage,
 (SELECT json_group_object(coverage_status,n) FROM (SELECT coverage_status,count(*) AS n FROM season_settlement_scrim_coverage c WHERE c.league_id=z.league_id AND c.season_id=z.season_id GROUP BY coverage_status)) AS scrim_coverage,
 (SELECT count(*) FROM season_settlement_source_gaps g WHERE g.league_id=z.league_id AND g.season_id=z.season_id AND g.stream='match') AS match_gaps,
 (SELECT count(*) FROM season_settlement_source_gaps g WHERE g.league_id=z.league_id AND g.season_id=z.season_id AND g.stream='scrim') AS scrim_gaps
 FROM seasons z WHERE z.league_id=? AND z.season_id=?`).bind(a.leagueId,a.seasonId).first();
 if(!s)fail('season_settlement_scope_unavailable');
 const blockers=['match_rating_stream_not_commissioned','competitive_ffa_rating_not_commissioned','settlement_policy_not_approved','archive_publication_not_commissioned'];
 if(s.status!=='closed')blockers.push('season_not_closed');
 if(!int(s.starts_at,1)||!int(s.ends_at,s.starts_at+1,now))blockers.push('season_cutoff_unconfirmed');
 if(!s.opening_policies||!s.seeds||s.registrations_without_seed)blockers.push('opening_seeds_unconfirmed');
 if(s.matches_without_event)blockers.push('matches_without_official_event');
 if(s.scrims_without_rating)blockers.push('scrims_without_rating_application');
 if(s.correction_holds)blockers.push('competition_corrections_held');
 if(s.stale_scrim_history)blockers.push('scrim_history_stale');
 if(s.stale_match_history)blockers.push('match_history_stale');
 if(!s.match_policies)blockers.push('match_rating_policy_unconfirmed');
 if(s.match_gaps)blockers.push('match_source_coverage_unconfirmed');
 if(s.scrim_gaps)blockers.push('scrim_source_coverage_unconfirmed');
 const coverage=(counts,gaps,stale)=>({status:stale?'stale':gaps?'blocked':'metadata_only',counts:JSON.parse(counts??'{}'),gapCount:gaps,authorityVerified:false,coverageComplete:false});
 return {schema:'zenith.season-settlement-readiness.v1',leagueId:a.leagueId,seasonId:a.seasonId,seasonStatus:s.status,cutoffAt:s.ends_at,counts:{openingSeeds:s.seeds,registrationsWithoutSeed:s.registrations_without_seed,matches:s.matches_total,matchesWithoutEvent:s.matches_without_event,competitiveScrims:s.scrims_total,scrimsWithoutRating:s.scrims_without_rating,correctionHolds:s.correction_holds},sourceCoverage:{matches:coverage(s.match_coverage,s.match_gaps,s.stale_match_history),scrims:coverage(s.scrim_coverage,s.scrim_gaps,s.stale_scrim_history)},blockers,finalizationAvailable:false,archivePublicationAvailable:false};
}
