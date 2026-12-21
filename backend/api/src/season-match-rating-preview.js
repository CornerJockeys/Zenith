// Preview only. Legacy reported round points are not validated current-run placements.
// No credit, persistent rating, salary change, or public endpoint is provided here.
const key=x=>typeof x==='string'&&x.length>0&&x.length<=160;
const integer=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const finite=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fail=x=>{throw Error(x)};
export function normalizeMatchEloPreviewPolicy(p){
 const fields=['method','kBase','kBonus','kDecay','denominator','provisionalMatches'];
 if(!p||Object.keys(p).length!==fields.length||fields.some(k=>!Object.hasOwn(p,k))||p.method!=='opponent_pairwise_reported_points_v1'||
 !finite(p.kBase,0,1000)||!finite(p.kBonus,0,1000)||p.kBase+p.kBonus<=0||!finite(p.kDecay,0,100)||!finite(p.denominator,1,1000000)||!integer(p.provisionalMatches,1,1000000))fail('invalid_match_elo_preview_policy');
 return Object.fromEntries(fields.map(k=>[k,p[k]]));
}
// Accept only a fully covered legacy-reported statistics input. An explicit
// no-credit contract distinguishes it from a future authoritative rating source.
export function matchRatingObservation(s){
 if(s?.schema!=='zenith.competition-statistics-input.v1'||s.sourceKind!=='publication'||s.status!=='reported'||s.quality!=='legacy_reported_unvalidated'||
 s.publicationMethod!=='normal'||s.verifierStatus!=='pass'||s.issues?.length!==0||!sha(s.sourceRawSha256)||!integer(s.eventId,1)||
 ![s.leagueId,s.seasonId,s.matchId,s.sourceId,s.division,s.stage,s.homeTeamKey,s.awayTeamKey].every(key)||s.homeTeamKey===s.awayTeamKey||
 !integer(s.mapsSeen,1)||s.mapsCounted!==s.mapsSeen||!integer(s.roundsSeen,1)||s.roundsSeen!==s.roundsCounted||!Array.isArray(s.rows)||s.rows.length!==s.roundsSeen*4)fail('match_rating_observation_unconfirmed');
 const groups=new Map(),maps=new Map(),identity=new Map();
 for(const r of s.rows){
  if(!integer(r.mapIndex,0,s.mapsSeen-1)||!key(r.mapUid)||!integer(r.roundIndex,0)||!integer(r.tmidNumber,1)||![s.homeTeamKey,s.awayTeamKey].includes(r.franchiseKey)||
  !integer(r.reportedPoints,0)||typeof r.reportedFinished!=='boolean'||typeof r.reportedDnf!=='boolean'||r.reportedFinished===r.reportedDnf)fail('match_rating_round_unconfirmed');
  if(maps.has(r.mapIndex)&&maps.get(r.mapIndex)!==r.mapUid||identity.has(r.tmidNumber)&&identity.get(r.tmidNumber)!==r.franchiseKey)fail('match_rating_round_unconfirmed');
  maps.set(r.mapIndex,r.mapUid);identity.set(r.tmidNumber,r.franchiseKey);
  const id=r.mapIndex+':'+r.roundIndex,group=groups.get(id)??[];
  group.push({tmidNumber:r.tmidNumber,franchiseKey:r.franchiseKey,points:r.reportedPoints});groups.set(id,group);
 }
 if(maps.size!==s.mapsSeen||groups.size!==s.roundsSeen)fail('match_rating_round_unconfirmed');
 for(const group of groups.values())if(group.length!==4||new Set(group.map(r=>r.tmidNumber)).size!==4||[s.homeTeamKey,s.awayTeamKey].some(t=>group.filter(r=>r.franchiseKey===t).length!==2))fail('match_rating_round_unconfirmed');
 return {schema:'zenith.match-rating-observation.v1',leagueId:s.leagueId,seasonId:s.seasonId,matchId:s.matchId,eventId:s.eventId,sourceId:s.sourceId,sourceRawSha256:s.sourceRawSha256,
  participants:[...identity.keys()].sort((a,b)=>a-b),rounds:[...groups.values()],quality:'reported_points_proxy',competitiveCreditAllowed:false};
}
// Pure calculation for normalized four-player round observations. Both callers
// validate identity and completeness first. This routine grants no authority.
export function calculateOpponentPairwiseMatchUpdates(policy,states,participants,rounds){
 if(!Array.isArray(states)||states.length!==participants.length||new Set(states.map(r=>r.tmidNumber)).size!==states.length||
 states.some(r=>!participants.includes(r.tmidNumber)||!integer(r.rating,0,2000)||!integer(r.matchesPlayed,0,Number.MAX_SAFE_INTEGER-1)))fail('invalid_match_rating_prior');
 const byId=new Map(states.map(r=>[r.tmidNumber,r])),totals=new Map(states.map(r=>[r.tmidNumber,{expected:0,actual:0,n:0}]));
 for(const round of rounds)for(const p of round){
  const t=totals.get(p.tmidNumber),prior=byId.get(p.tmidNumber);
  for(const q of round)if(q.franchiseKey!==p.franchiseKey){
   t.expected+=1/(1+10**((byId.get(q.tmidNumber).rating-prior.rating)/policy.denominator));
   t.actual+=p.points===q.points?0.5:p.points>q.points?1:0;t.n++;
  }
 }
 return participants.map(id=>{
  const p=byId.get(id),t=totals.get(id),expectedScore=t.expected/t.n,actualScore=t.actual/t.n;
  const kFactor=policy.kBase+policy.kBonus*Math.exp(-policy.kDecay*p.matchesPlayed);
  const newRating=Math.max(0,Math.min(2000,Math.round(p.rating+kFactor*(actualScore-expectedScore))));
  return {tmidNumber:id,oldRating:p.rating,newRating,ratingDelta:newRating-p.rating,expectedScore,actualScore,kFactor,comparisons:t.n,oldMatchesPlayed:p.matchesPlayed,newMatchesPlayed:p.matchesPlayed+1,provisional:p.matchesPlayed+1<policy.provisionalMatches};
 });
}
export function previewMatchElo(policy,states,statistics){
 policy=normalizeMatchEloPreviewPolicy(policy);
 const o=matchRatingObservation(statistics);
 const updates=calculateOpponentPairwiseMatchUpdates(policy,states,o.participants,o.rounds);
 return {schema:'zenith.match-elo-preview.v1',observation:o,policy,updates,competitiveCreditAllowed:false,officialRatingChanged:false,blockers:['reported_points_proxy_not_approved','current_run_evidence_not_validated','match_rating_stream_not_commissioned']};
}
// Canonical source, opening baseline only. Deliberately does not claim to be
// current match Elo or a chronological reconstruction of season history.
export async function readOpeningMatchEloPreview(db,bucket,a,{readEvent,readStatisticsPage}={}){
 if(!key(a?.leagueId)||!integer(a?.eventId,1))fail('invalid_match_rating_scope');
 const policy=normalizeMatchEloPreviewPolicy(a.policy);
 readEvent??=(await import('./league-competition-events.js')).readCompetitionEvent;
 readStatisticsPage??=(await import('./competition-statistics.js')).readCompetitionStatisticsPage;
 const scope={leagueId:a.leagueId,eventId:a.eventId};
 const e=await readEvent(db,bucket,scope);
 if(e.leagueId!==a.leagueId||e.eventId!==a.eventId||e.sourceKind!=='publication'||e.issues?.length!==0||!integer(e.scope?.scheduledStartAt,1)||!sha(e.source?.resultSha256))fail('match_rating_source_unconfirmed');
 const page=await readStatisticsPage(db,bucket,{leagueId:a.leagueId,afterEventId:a.eventId-1,throughEventId:a.eventId,limit:1});
 const s=page.statistics?.[0];
 if(page.statistics?.length!==1||s?.leagueId!==a.leagueId||s?.eventId!==a.eventId||s?.matchId!==e.matchId||s?.seasonId!==e.scope.seasonId||s?.sourceId!==e.sourceId||s?.sourceRawSha256!==e.result?.sourceRawSha256)fail('match_rating_source_changed');
 const o=matchRatingObservation(s);
 const rows=(await db.prepare('SELECT tmid_number,rating,recorded_at FROM season_rating_seeds WHERE league_id=? AND season_id=? AND tmid_number IN (SELECT value FROM json_each(?))').bind(a.leagueId,o.seasonId,JSON.stringify(o.participants)).all()).results??[];
 if(rows.length!==o.participants.length||rows.some(r=>!integer(r.recorded_at,1,e.scope.scheduledStartAt-1)))fail('match_rating_opening_seed_missing');
 const again=await readEvent(db,bucket,scope);
 if(again.issues?.length!==0||again.sourceId!==e.sourceId||again.source?.resultSha256!==e.source.resultSha256)fail('match_rating_source_changed');
 return {...previewMatchElo(policy,rows.map(r=>({tmidNumber:r.tmid_number,rating:r.rating,matchesPlayed:0})),s),baseline:'season_opening_seed_only',sourceResultSha256:e.source.resultSha256};
}
