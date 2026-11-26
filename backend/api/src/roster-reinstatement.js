import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readDisplacedEligibility} from "./displaced-eligibility.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
import {readEligibilityHistory} from "./competition-eligibility.js";
import {buildSlotLineage} from "./competition-usage.js";
const fail=code=>{throw Error(code)};
const pos=x=>Number.isSafeInteger(x)&&x>0;
const text=x=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=500;
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
async function context(db,args,now){
 const {leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(![leagueId,seasonId,division,franchiseKey,input?.displacementId,input?.reason].every(text)||!pos(actorTmidNumber)||!pos(now)||!pos(input.tmidNumber)||input.confirm!==true||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_reinstatement_request");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(await generation(db,leagueId)!==input.expectedGeneration)fail("reinstatement_context_changed");
 const [p,r,latest,season]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId),db.prepare("SELECT status,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first()]);
 const rule=p?.policy.rosterManagement?.reinstatement;
 if(!rule||!r||r.policyRevision!==p.revision||p.revision!==input.expectedPolicyRevision||r.revision!==input.expectedRosterRevision||latest?.revision!==r.revision||season?.status!=="active"||season.ends_at!=null&&season.ends_at<=now)fail("reinstatement_context_changed");
 const next=structuredClone(r.roster),g=next.groups.find(x=>x.division===division&&x.franchiseKey===franchiseKey),member=g?.displacedPlayers?.find(x=>x.displacementId===input.displacementId&&x.tmidNumber===input.tmidNumber);
 if(!member||!await db.prepare("SELECT 1 AS ok FROM franchises WHERE league_id=? AND franchise_key=? AND status='active'").bind(leagueId,franchiseKey).first())fail("reinstatement_context_changed");
 const affiliation=await db.prepare("SELECT m.status,m.left_at,m.joined_at,p.membership_status,p.tm_account_id FROM season_roster_memberships m JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number WHERE m.league_id=? AND m.season_id=? AND m.franchise_key=? AND m.membership_id=? AND m.tmid_number=?").bind(leagueId,seasonId,franchiseKey,member.membershipId,member.tmidNumber).first();
 if(affiliation?.status!=="active"||affiliation.left_at!==null||affiliation.joined_at>now||affiliation.membership_status!=="active"||affiliation.tm_account_id!==member.accountId)fail("reinstatement_affiliation_changed");
 const [eligibility,moderation]=await Promise.all([readDisplacedEligibility(db,{leagueId,seasonId,division,asOf:now,policy:p,roster:r}),readModerationRestrictions(db,{leagueId,tmidNumbers:[member.tmidNumber],asOf:now})]);
 const e=eligibility.find(x=>x.displacementId===member.displacementId&&x.tmidNumber===member.tmidNumber);
 if(e?.eligible!==true||moderation[0]?.moderationActive!==false||!pos(e.reviewEffectiveAt))fail("reinstatement_clearance_required");
 const checkpoint=await db.prepare("SELECT * FROM competition_reinstatement_clearances WHERE displacement_id=? AND league_id=?").bind(member.displacementId,leagueId).first();
 return {p,r,next,g,member,e,rule,checkpoint};
}
// A staff-observed first dual-clearance checkpoint is immutable. Later
// restrictions block return, but do not silently restart the grace clock.
export async function recordReinstatementClearance(db,args,{now=Math.floor(Date.now()/1000)}={}){
 const c=await context(db,args,now),{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(c.checkpoint)return {displacementId:c.member.displacementId,clearedAt:c.checkpoint.cleared_at,graceDeadline:c.checkpoint.grace_deadline};
 const deadline=c.rule.graceSeconds===null?null:now+c.rule.graceSeconds;
 await db.prepare("INSERT INTO competition_reinstatement_clearances(displacement_id,league_id,season_id,division,franchise_key,tmid_number,policy_revision,roster_revision,personal_review_at,cleared_at,grace_deadline,expected_generation,actor_tmid_number,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(c.member.displacementId,leagueId,seasonId,division,franchiseKey,c.member.tmidNumber,c.p.revision,c.r.revision,c.e.reviewEffectiveAt,now,deadline,input.expectedGeneration,actorTmidNumber,input.reason.trim()).run();
 return {displacementId:c.member.displacementId,clearedAt:now,graceDeadline:deadline};
}
export async function reinstateDisplacedPlayer(db,args,{now=Math.floor(Date.now()/1000)}={}){
 const c=await context(db,args,now),{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(!c.checkpoint||c.checkpoint.cleared_at>now)fail("reinstatement_checkpoint_required");
 if(c.p.policy.slotInheritance?.usage!=="inherit_slot"||c.r.effectiveAt>=now)fail("reinstatement_context_changed");
 const slot=c.g.slots?.find(x=>x.slotKey===input.slotKey);
 if(!slot||slot.membershipId!==null||c.g.players.length>=c.p.policy.rosterSize)fail("reinstatement_vacancy_required");
 const revision=c.r.revision+1,member={...c.member,slotKey:slot.slotKey};delete member.displacedAt;delete member.displacementId;
 slot.membershipId=member.membershipId;c.g.players.push(member);c.g.players.sort((x,y)=>x.tmidNumber-y.tmidNumber);c.g.displacedPlayers=c.g.displacedPlayers.filter(x=>x.displacementId!==c.member.displacementId);
 // Resolve the destination epoch against the proposed revision, not the old
 // occupant. Write an independent eligibility attestation in the same batch.
 const history=await readEligibilityHistory(db,{leagueId,seasonId,division,asOf:now});
 if(!history.coverageComplete)fail("reinstatement_history_incomplete");
 const h={...history,rosters:[...history.rosters,{revision,effectiveAt:now,policyRevision:c.p.revision,roster:c.next}]};
 const lineage=buildSlotLineage({...h,axis:"eligibility",division,franchiseKey,asOf:now});
 const epoch=lineage.slots.find(x=>x.slotKey===slot.slotKey);
 if(!epoch?.known||epoch.occupant!==member.tmidNumber)fail("reinstatement_slot_unconfirmed");
 const audit=db.prepare("INSERT INTO competition_roster_reinstatements(displacement_id,league_id,season_id,division,franchise_key,tmid_number,slot_key,membership_id,policy_revision,previous_roster_revision,new_roster_revision,personal_review_at,effective_at,expected_generation,actor_tmid_number,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(c.member.displacementId,leagueId,seasonId,division,franchiseKey,member.tmidNumber,slot.slotKey,member.membershipId,c.p.revision,c.r.revision,revision,c.e.reviewEffectiveAt,now,input.expectedGeneration,actorTmidNumber,input.reason.trim());
 const write=db.prepare("INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,revision,now,c.p.revision,JSON.stringify(c.next),actorTmidNumber,input.reason.trim(),now);
 const review=db.prepare("INSERT INTO competition_eligibility_reviews(league_id,season_id,division,franchise_key,slot_key,epoch_revision,effective_at,policy_revision,roster_revision,reviewed_tmid_number,decision,eligible_from,eligible_through,actor_tmid_number,reason,source_reference,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,'window',?,?,?,?,?,?)").bind(leagueId,seasonId,division,franchiseKey,slot.slotKey,epoch.epoch,now,c.p.revision,revision,member.tmidNumber,c.e.eligibleFrom,c.e.eligibleThrough,actorTmidNumber,input.reason.trim(),"Displaced eligibility "+c.member.displacementId+" @ "+c.e.reviewEffectiveAt,now);
 await db.batch([audit,write,review]);
 return {displacementId:c.member.displacementId,tmidNumber:member.tmidNumber,slotKey:slot.slotKey,rosterRevision:revision,effectiveAt:now};
}
