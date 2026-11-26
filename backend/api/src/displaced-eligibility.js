import {normalizeEligibilityDecision,evaluateEligibilityWindow} from "./competition-eligibility.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
const fail=code=>{throw Error(code)};
const pos=x=>Number.isSafeInteger(x)&&x>0;
const text=x=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=500;
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const policyReady=p=>p?.policy?.eligibility?.method==="reviewed_window"&&p.policy.eligibility.timezone==="America/New_York"&&p.policy.eligibility.warningDays===7;
export async function recordDisplacedEligibility(db,{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input},{now=Math.floor(Date.now()/1000)}={}){
 if(![leagueId,seasonId,division,franchiseKey,input?.displacementId,input?.reason,input?.sourceReference].every(text)||!pos(actorTmidNumber)||!pos(now)||!pos(input.tmidNumber)||input.confirm!==true||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_displaced_eligibility_review");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(await generation(db,leagueId)!==input.expectedGeneration)fail("displaced_eligibility_context_changed");
 const [p,r]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now)]);
 if(!policyReady(p)||p.revision!==input.expectedPolicyRevision||r?.revision!==input.expectedRosterRevision||r.policyRevision!==p.revision)fail("displaced_eligibility_context_changed");
 const g=r.roster.groups.find(g=>g.franchiseKey===franchiseKey&&g.division===division);
 const member=g?.displacedPlayers?.find(x=>x.displacementId===input.displacementId&&x.tmidNumber===input.tmidNumber);
 if(!member||member.displacedAt>now)fail("displaced_eligibility_context_changed");
 const decision=normalizeEligibilityDecision(input);
 const write=await db.prepare("INSERT INTO competition_displaced_eligibility_reviews(displacement_id,effective_at,league_id,season_id,division,franchise_key,tmid_number,membership_id,policy_revision,roster_revision,expected_generation,decision,eligible_from,eligible_through,actor_tmid_number,reason,source_reference) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(member.displacementId,now,leagueId,seasonId,division,franchiseKey,member.tmidNumber,member.membershipId,p.revision,r.revision,input.expectedGeneration,decision.decision,decision.eligibleFrom,decision.eligibleThrough,actorTmidNumber,input.reason.trim(),input.sourceReference.trim()).run();
 if(Number(write.meta?.changes??0)!==1)fail("displaced_eligibility_context_changed");
 return {displacementId:member.displacementId,tmidNumber:member.tmidNumber,effectiveAt:now,...decision};
}
export async function readDisplacedEligibility(db,{leagueId,seasonId,division,asOf,policy,roster}){
 const members=(roster?.roster?.groups??[]).filter(g=>g.division===division).flatMap(g=>(g.displacedPlayers??[]).map(x=>({...x,franchiseKey:g.franchiseKey})));
 if(!members.length)return [];
 const unknown=x=>({displacementId:x.displacementId,tmidNumber:x.tmidNumber,franchiseKey:x.franchiseKey,...evaluateEligibilityWindow(null,asOf),reviewEffectiveAt:null});
 if(members.length>200||!policyReady(policy)||roster.policyRevision!==policy.revision)return members.map(unknown);
 const rows=[];
 for(let i=0;i<members.length;i+=80){
  const ids=members.slice(i,i+80).map(x=>x.displacementId);
  rows.push(...((await db.prepare("SELECT d.* FROM competition_displaced_eligibility_reviews d WHERE d.league_id=? AND d.season_id=? AND d.division=? AND d.displacement_id IN ("+ids.map(()=>"?").join(",")+") AND d.effective_at=(SELECT MAX(x.effective_at) FROM competition_displaced_eligibility_reviews x WHERE x.displacement_id=d.displacement_id AND x.effective_at<=?)").bind(leagueId,seasonId,division,...ids,asOf).all()).results??[]));
 }
 return members.map(x=>{
  const d=rows.find(r=>r.displacement_id===x.displacementId&&r.tmid_number===x.tmidNumber&&r.membership_id===x.membershipId&&r.franchise_key===x.franchiseKey&&r.policy_revision===policy.revision&&r.effective_at>=x.displacedAt);
  return d?{...unknown(x),...evaluateEligibilityWindow({decision:d.decision,eligibleFrom:d.eligible_from,eligibleThrough:d.eligible_through},asOf),reviewEffectiveAt:d.effective_at}:unknown(x);
 });
}
