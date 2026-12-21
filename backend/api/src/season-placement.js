// Read-only Zenith placement model. No defaults and no competitive credit.
const DAY=86400;
const int=(x,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const num=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
const key=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const fail=()=>{throw Error('invalid_placement_input');};
function curve(values,field,min,max,ascending){
 if(!Array.isArray(values)||values.length<2||values.length>64)fail();
 for(let i=0;i<values.length;i++){
  const p=values[i],prev=values[i-1];
  if(!p||!int(p[field],min,max)||!int(p.rating,0,2000)
   ||(prev&&(prev[field]>=p[field]||(ascending?prev.rating>p.rating:prev.rating<p.rating))))fail();
 }
}
function interpolate(points,field,x,logarithmic=false){
 if(x<points[0][field]||x>points.at(-1)[field])return null;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  if(x===a[field])return a.rating;
  if(x===b[field])return b.rating;
  if(x<b[field]){
   const delta=x-a[field],span=b[field]-a[field];
   const fraction=logarithmic?Math.log1p(delta/(1+a[field]))/Math.log1p(span/(1+a[field])):delta/span;
   return a.rating+(b.rating-a.rating)*fraction;
  }
 }
 return null;
}
export function normalizeInitialPlacementPolicy(policy){
 if(!policy||policy.method!=='zenith_trophy_cotd_v1'
  ||!num(policy.cotdWeight,0,1)||policy.cotdWeight===0||policy.cotdWeight===1
  ||!int(policy.minCotdSamples,1,512)||!int(policy.cotdWindowDays,1,365)
  ||!int(policy.maxEvidenceAgeDays,1,30)||!int(policy.maxSignalGap,0,2000))fail();
 curve(policy.trophyCurve,'points',0,Number.MAX_SAFE_INTEGER,true);
 curve(policy.cotdCurve,'division',1,100000,false);
 return {method:policy.method,cotdWeight:policy.cotdWeight,minCotdSamples:policy.minCotdSamples,cotdWindowDays:policy.cotdWindowDays,maxEvidenceAgeDays:policy.maxEvidenceAgeDays,maxSignalGap:policy.maxSignalGap,trophyCurve:policy.trophyCurve.map(({points,rating})=>({points,rating})),cotdCurve:policy.cotdCurve.map(({division,rating})=>({division,rating}))};
}
export function previewInitialPlacement(policy,evidence,{asOf=Math.floor(Date.now()/1000)}={}){
 policy=normalizeInitialPlacementPolicy(policy);
 if(!int(asOf,1))fail();
 if(!evidence||evidence.source!=='tmio_staff_reviewed'||!uuid(evidence.accountId)
  ||!int(evidence.observedAt,1,asOf)||typeof evidence.cotdWindowComplete!=='boolean'
  ||!(evidence.trophyPoints===null||int(evidence.trophyPoints,0))
  ||!Array.isArray(evidence.cotdEntries)||evidence.cotdEntries.length>512)fail();
 const start=evidence.observedAt-policy.cotdWindowDays*DAY,seen=new Set();
 for(const e of evidence.cotdEntries){
  if(!e||!key(e.competitionId)||seen.has(e.competitionId)||!int(e.playedAt,Math.max(1,start),evidence.observedAt)||!int(e.division,1,100000))fail();
  seen.add(e.competitionId);
 }
 const findings=[];
 if(asOf-evidence.observedAt>policy.maxEvidenceAgeDays*DAY)findings.push('evidence_stale');
 if(!evidence.cotdWindowComplete)findings.push('cotd_window_not_attested');
 const sampleCount=evidence.cotdEntries.length;
 if(sampleCount<policy.minCotdSamples)findings.push('cotd_sample_insufficient');
 const averageDivision=sampleCount?evidence.cotdEntries.reduce((sum,e)=>sum+e.division,0)/sampleCount:null;
 const trophyRating=evidence.trophyPoints===null?null:interpolate(policy.trophyCurve,'points',evidence.trophyPoints,true);
 const cotdRating=averageDivision===null?null:interpolate(policy.cotdCurve,'division',averageDivision);
 if(trophyRating===null)findings.push(evidence.trophyPoints===null?'trophy_points_missing':'trophy_outside_calibration');
 if(cotdRating===null&&sampleCount)findings.push('cotd_outside_calibration');
 if(trophyRating!==null&&cotdRating!==null&&Math.abs(trophyRating-cotdRating)>policy.maxSignalGap)findings.push('signals_disagree');
 const rating=findings.length?null:Math.round((trophyRating*(1-policy.cotdWeight)+cotdRating*policy.cotdWeight)/5)*5;
 return {schema:'zenith.initial-placement-preview.v1',method:policy.method,status:rating===null?'review_required':'candidate',findings,asOf,
  evidence:{source:evidence.source,observedAt:evidence.observedAt,trophyPoints:evidence.trophyPoints,cotdWindowStart:start,cotdWindowComplete:evidence.cotdWindowComplete,sampleCount,averageDivision},
  components:{trophyRating,cotdRating},candidate:rating===null?null:{rating,salary:rating/10,salaryHalfUnits:rating/5},
  automaticAssignmentAllowed:false,competitiveCreditAllowed:false};
}
export async function previewPlayerInitialPlacement(db,{leagueId,seasonId,tmidNumber,actorTmidNumber,input},{asOf=Math.floor(Date.now()/1000)}={}){
 if(!key(leagueId)||!key(seasonId)||!int(tmidNumber,1)||!int(asOf,1)||!input)fail();
 if(!int(actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())throw Error('league_admin_required');
 const context=await db.prepare(`SELECT p.tm_account_id,
 EXISTS(SELECT 1 FROM player_salary_history h WHERE h.league_id=p.league_id AND h.tmid_number=p.tmid_number) AS has_salary,
 EXISTS(SELECT 1 FROM scrim_elo_ledger l WHERE l.league_id=p.league_id AND l.tmid_number=p.tmid_number) AS has_elo
 FROM seasons s JOIN player_records p ON p.league_id=s.league_id AND p.tmid_number=?
 WHERE s.league_id=? AND s.season_id=? AND s.status IN('planned','registration','active')
 AND (s.ends_at IS NULL OR s.ends_at>?) AND p.membership_status='active'`).bind(tmidNumber,leagueId,seasonId,asOf).first();
 if(!context)throw Error('placement_scope_unavailable');
 if(!uuid(context.tm_account_id)||!uuid(input.evidence?.accountId)||context.tm_account_id.toLowerCase()!==input.evidence.accountId.toLowerCase())fail();
 const result=previewInitialPlacement(input.policy,input.evidence,{asOf});
 if(context.has_salary||context.has_elo){
  result.status='review_required';result.candidate=null;result.findings.push('existing_league_rating_history');
 }
 return {...result,leagueId,seasonId,tmidNumber};
}
