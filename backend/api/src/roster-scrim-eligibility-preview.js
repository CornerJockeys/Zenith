import {calculateScrimEligibilityPreview} from "./scrim-eligibility-preview.js";
import {readClassifiedDivisionRoster} from "./classified-division-roster.js";
import {getSeasonCompetitionPolicy} from "./season-competition-policy.js";
import {easternDate} from "./competition-eligibility.js";
import {easternMidnight} from "./scheduling/season-structure.js";
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const summary=(v)=>({status:v.status,candidateEligible:v.candidateEligible,activePoints:v.activePoints,qualifyingScrims:v.qualifyingScrims??null,requiredPoints:v.requiredPoints??null,pointsNeeded:v.pointsNeeded,eligibleThrough:v.eligibleThrough,daysRemaining:v.daysRemaining,warning:v.warning,nextExpiration:v.nextExpiration,issues:v.issues});
// Explicitly separate personal point evidence from slot-derived reviewed
// eligibility. No automatic state transition while source is uncommissioned.
export function compareScrimEligibility({member,preview,pendingScrims=0}){
 if(!pos(member?.tmidNumber)||!Number.isSafeInteger(pendingScrims)||pendingScrims<0)fail("invalid_scrim_eligibility_comparison");
 const reviewed=member.eligible??null,moderation=member.moderationSuspended===true?true:member.moderationSuspended===false?false:null;
 const reviewStatus=moderation===true?"moderation_blocked":pendingScrims>0?"credit_review_pending":preview.candidateEligible===null?"candidate_unknown":reviewed===null?"reviewed_clearance_unknown":reviewed!==preview.candidateEligible?"review_candidate_differ":"review_candidate_agree";
 return {tmidNumber:member.tmidNumber,designation:member.designation,slotKey:member.slotKey??null,reviewedEligible:reviewed,moderationSuspended:moderation,reviewedCompetitiveClearance:member.competitiveClearance??null,pendingScrims,reviewStatus,automaticDecisionAllowed:false,pointsPreview:summary(preview)};
}
// Bounded batch read; no partial division result can masquerade as complete.
export async function readRosterScrimEligibilityPreview(db,{leagueId,seasonId,division,asOf,view=null}){
 if(![leagueId,seasonId,division].every(x=>typeof x==="string"&&x.length>0)||!pos(asOf))fail("invalid_scrim_eligibility_scope");
 const before=await gen(db,leagueId),policy=await getSeasonCompetitionPolicy(db,leagueId,seasonId,asOf);
 const rule=policy?.policy?.scrimEligibilityPreview?.divisions?.[division]??null;
 if(!rule)return null;
 const classified=view??await readClassifiedDivisionRoster(db,{leagueId,seasonId,division,asOf});
 const base={schema:"zenith.roster-scrim-eligibility-preview.v1",leagueId,seasonId,division,asOf,policyRevision:policy.revision,rosterRevision:classified.rosterRevision,sourceCommissioned:false,automaticDecisionAllowed:false,groups:[]};
 const unknown=issue=>({...base,status:"unknown",issues:[issue]});
 if(classified.asOf!==asOf||classified.policyRevision!==policy.revision||!classified.rosterRevision||classified.division!==division||classified.issues.includes("classified_roster_context_unconfirmed"))return unknown("scrim_eligibility_roster_unconfirmed");
 const members=classified.groups.flatMap(g=>[...g.active,...g.substitutes,...g.suspended,...g.displaced]);
 const ids=members.map(m=>m.tmidNumber);
 if(ids.length>200||ids.some(x=>!pos(x))||new Set(ids).size!==ids.length)return unknown("scrim_eligibility_roster_limit");
 const earliest=easternMidnight(new Date(Date.parse(easternDate(asOf)+"T00:00:00Z")-(rule.validDays-1)*86400000).toISOString().slice(0,10));
 const args=[leagueId,seasonId,JSON.stringify(ids),earliest,asOf,asOf,JSON.stringify(rule.queues)];
 const rows=(await db.prepare("SELECT l.tmid_number AS tmidNumber,a.scrim_id AS scrimId,a.queue_key AS queueKey,a.policy,a.points,a.closed_at AS closedAt,a.applied_at AS appliedAt,CASE WHEN s.status='closed' AND s.evidence_revision=a.evidence_revision AND s.closed_at=a.closed_at AND r.result_sha256=a.result_sha256 AND NOT EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=a.league_id AND h.target_kind='scrim' AND h.target_id=a.scrim_id) THEN 'current' ELSE 'stale' END AS sourceStatus FROM scrim_point_ledger l JOIN scrim_point_applications a ON a.league_id=l.league_id AND a.scrim_id=l.scrim_id LEFT JOIN scrim_intake_sessions s ON s.league_id=a.league_id AND s.scrim_id=a.scrim_id LEFT JOIN scrim_accepted_results r ON r.league_id=a.league_id AND r.scrim_id=a.scrim_id WHERE l.league_id=? AND a.season_id=? AND l.tmid_number IN(SELECT value FROM json_each(?)) AND a.closed_at>=? AND a.closed_at<=? AND a.applied_at<=? AND EXISTS(SELECT 1 FROM json_each(?) q WHERE json_extract(q.value,'$.queueKey')=a.queue_key AND json_extract(q.value,'$.kind')=a.policy) ORDER BY l.tmid_number,a.closed_at,a.scrim_id LIMIT 5001").bind(...args).all()).results??[];
 // An unresolved closed scrim is a review candidate, not an award or proof
 // that a person completed it. Include late application as pending at asOf.
 const pending=(await db.prepare("SELECT t.tmid_number AS tmidNumber,count(*) AS n FROM scrim_intake_participants t JOIN scrim_intake_sessions s ON s.league_id=t.league_id AND s.scrim_id=t.scrim_id JOIN scrim_validity_bindings b ON b.league_id=s.league_id AND b.scrim_id=s.scrim_id JOIN scrim_validity_policies v ON v.league_id=b.league_id AND v.season_id=b.season_id AND v.queue_key=b.queue_key AND v.policy=b.policy AND v.revision=b.revision LEFT JOIN scrim_point_applications a ON a.league_id=s.league_id AND a.scrim_id=s.scrim_id WHERE t.league_id=? AND s.season_id=? AND t.tmid_number IN(SELECT value FROM json_each(?)) AND s.status='closed' AND s.closed_at>=? AND s.closed_at<=? AND (a.scrim_id IS NULL OR a.applied_at>?) AND v.enabled=1 AND v.eligibility_points>0 AND EXISTS(SELECT 1 FROM json_each(?) q WHERE json_extract(q.value,'$.queueKey')=s.queue_key AND json_extract(q.value,'$.kind')=s.policy) GROUP BY t.tmid_number").bind(...args).all()).results??[];
 if(before!==await gen(db,leagueId))fail("scrim_eligibility_context_changed");
 if(rows.length>5000)return unknown("scrim_eligibility_coverage_incomplete");
 const byId=new Map(),pendingById=new Map(pending.map(x=>[x.tmidNumber,Number(x.n)]));
 for(const row of rows){const list=byId.get(row.tmidNumber)??[];list.push(row);byId.set(row.tmidNumber,list);}
 const compare=m=>{const entries=byId.get(m.tmidNumber)??[];return compareScrimEligibility({member:m,preview:calculateScrimEligibilityPreview({rule,entries,asOf,coverageComplete:entries.length<=1000}),pendingScrims:pendingById.get(m.tmidNumber)??0});};
 return {...base,status:"preview",issues:[],groups:classified.groups.map(g=>({franchiseKey:g.franchiseKey,players:[...g.active,...g.substitutes,...g.suspended,...g.displaced].map(compare).sort((a,b)=>a.tmidNumber-b.tmidNumber)}))};
}
