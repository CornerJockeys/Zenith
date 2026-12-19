import {normalizeScrimEligibilityPreview} from "./scrim-eligibility-policy.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
import {easternDate} from "./competition-eligibility.js";
import {easternMidnight} from "./scheduling/season-structure.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,a,b=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const fail=x=>{throw Error(x)};
const day=date=>Date.parse(date+"T00:00:00Z")/86400000;
const date=n=>new Date(n*86400000).toISOString().slice(0,10);
const safeAdd=(a,b)=>{if(!Number.isSafeInteger(a+b))fail("invalid_scrim_point_evidence");return a+b;};
const base={schema:"zenith.scrim-eligibility-preview.v1",officialEligible:null,enforcementAllowed:false,sourceCommissioned:false,timezone:"America/New_York",warningDays:7};
// Civil-day lifetime includes the award's close date. Delayed application does
// not extend validity. Forecast assumes no additional awards or policy changes.
export function calculateScrimEligibilityPreview({rule,entries,asOf,coverageComplete=false}){
 if(!int(asOf,1))fail("invalid_scrim_eligibility_scope");
 const today=easternDate(asOf);
 const unknown=issues=>({...base,asOf,date:today,status:"unknown",issues,candidateEligible:null,activePoints:null,qualifyingScrims:null,pointsNeeded:null,eligibleThrough:null,daysRemaining:null,warning:false,nextExpiration:null,rolloffs:[]});
 if(!rule)return unknown(["scrim_eligibility_policy_unconfigured"]);
 const normalized=normalizeScrimEligibilityPreview({divisions:{candidate:rule}},["candidate"]).divisions.candidate;
 if(!Array.isArray(entries)||!coverageComplete)return unknown(["scrim_eligibility_coverage_incomplete"]);
 const allowed=new Set(normalized.queues.map(q=>JSON.stringify([q.queueKey,q.kind])));
 const seen=new Set(),losses=new Map();let total=0,qualifyingScrims=0,stale=false;
 for(const e of entries){
  if(!key(e?.scrimId)||!key(e.queueKey)||!["competitive","casual"].includes(e.policy)||!int(e.points,1,1000000)||!int(e.closedAt,1)||!int(e.appliedAt,e.closedAt)||!["current","stale"].includes(e.sourceStatus)||seen.has(e.scrimId))fail("invalid_scrim_point_evidence");
  seen.add(e.scrimId);
  if(!allowed.has(JSON.stringify([e.queueKey,e.policy]))||e.closedAt>asOf||e.appliedAt>asOf)continue;
  const expiresDate=date(day(easternDate(e.closedAt))+normalized.validDays);
  if(expiresDate<=today)continue;
  if(e.sourceStatus!=="current"){stale=true;continue;}
  total=safeAdd(total,e.points);qualifyingScrims++;
  losses.set(expiresDate,safeAdd(losses.get(expiresDate)??0,e.points));
 }
 if(stale)return unknown(["scrim_eligibility_source_stale"]);
 const eligible=total>=normalized.requiredPoints;
 let remaining=total,through=null;
 const rolloffs=[...losses.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([expiresDate,points])=>{
  remaining-=points;
  if(eligible&&through===null&&remaining<normalized.requiredPoints)through=date(day(expiresDate)-1);
  return {expiresDate,expiresAt:easternMidnight(expiresDate),points,remainingPoints:remaining};
 });
 const daysRemaining=through===null?null:day(through)-day(today);
 return {...base,asOf,date:today,status:eligible?"meets_threshold":"below_threshold",issues:[],candidateEligible:eligible,requiredPoints:normalized.requiredPoints,activePoints:total,qualifyingScrims,pointsNeeded:Math.max(0,normalized.requiredPoints-total),eligibleThrough:through,daysRemaining,warning:eligible&&daysRemaining!==null&&daysRemaining<7,nextExpiration:rolloffs[0]??null,rolloffs};
}
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export async function readScrimEligibilityPreview(db,args,{now=Math.floor(Date.now()/1000)}={}){
 const {leagueId,seasonId,division,tmidNumber,asOf=now}=args;
 if(![leagueId,seasonId,division].every(key)||!int(tmidNumber,1)||!int(asOf,1,now))fail("invalid_scrim_eligibility_scope");
 const before=await generation(db,leagueId);
 const policy=await getSeasonCompetitionPolicy(db,leagueId,seasonId,asOf);
 const rule=policy?.policy?.scrimEligibilityPreview?.divisions?.[division]??null;
 const scope={leagueId,seasonId,division,tmidNumber,policyRevision:policy?.revision??null};
 if(!await db.prepare("SELECT 1 AS ok FROM player_records WHERE league_id=? AND tmid_number=?").bind(leagueId,tmidNumber).first())fail("scrim_eligibility_player_not_found");
 if(!rule)return {...scope,...calculateScrimEligibilityPreview({rule:null,entries:[],asOf})};
 const earliest=easternMidnight(date(day(easternDate(asOf))-rule.validDays+1));
 // Bounded single statement over only the active candidate window; no
 // silently truncated history. Current source integrity is conservative for past reads.
 const rows=(await db.prepare("SELECT a.scrim_id AS scrimId,a.queue_key AS queueKey,a.policy,a.points,a.closed_at AS closedAt,a.applied_at AS appliedAt,CASE WHEN s.status='closed' AND s.evidence_revision=a.evidence_revision AND s.closed_at=a.closed_at AND r.result_sha256=a.result_sha256 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=a.league_id AND h.target_kind='scrim' AND h.target_id=a.scrim_id) THEN 'current' ELSE 'stale' END AS sourceStatus FROM scrim_point_ledger l JOIN scrim_point_applications a ON a.league_id=l.league_id AND a.scrim_id=l.scrim_id LEFT JOIN scrim_intake_sessions s ON s.league_id=a.league_id AND s.scrim_id=a.scrim_id LEFT JOIN scrim_accepted_results r ON r.league_id=a.league_id AND r.scrim_id=a.scrim_id WHERE l.league_id=? AND a.season_id=? AND l.tmid_number=? AND a.closed_at>=? AND a.closed_at<=? AND a.applied_at<=? AND EXISTS(SELECT 1 FROM json_each(?) q WHERE json_extract(q.value,'$.queueKey')=a.queue_key AND json_extract(q.value,'$.kind')=a.policy) ORDER BY a.closed_at,a.scrim_id LIMIT 1001").bind(leagueId,seasonId,tmidNumber,earliest,asOf,asOf,JSON.stringify(rule.queues)).all()).results??[];
 if(before!==await generation(db,leagueId))fail("scrim_eligibility_context_changed");
 return {...scope,rule,...calculateScrimEligibilityPreview({rule,entries:rows,asOf,coverageComplete:rows.length<=1000})};
}
