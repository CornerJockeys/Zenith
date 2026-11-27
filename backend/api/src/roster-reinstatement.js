import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readDisplacedEligibility} from "./displaced-eligibility.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
import {readEligibilityHistory} from "./competition-eligibility.js";
import {buildSlotLineage} from "./competition-usage.js";
const fail=code=>{throw Error(code)};
const pos=x=>Number.isSafeInteger(x)&&x>0;
const text=x=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=500;
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
async function context(db,args,now,automatic=false){
 const {leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(![leagueId,seasonId,division,franchiseKey,input?.displacementId,input?.reason].every(text)||!pos(actorTmidNumber)||!pos(now)||!pos(input.tmidNumber)||input.confirm!==true||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_reinstatement_request");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(await generation(db,leagueId)!==input.expectedGeneration)fail("reinstatement_context_changed");
 const [p,r,latest,season]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId),db.prepare("SELECT status,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first()]);
 const rule=p?.policy.rosterManagement?.reinstatement;
 if(automatic&&rule?.returnMode!=="automatic_vacancy"&&rule?.returnMode!=="staff_reviewed")fail("reinstatement_automatic_disabled");
 if(!rule||!r||r.policyRevision!==p.revision||p.revision!==input.expectedPolicyRevision||r.revision!==input.expectedRosterRevision||latest?.revision!==r.revision||season?.status!=="active"||season.ends_at!=null&&season.ends_at<=now)fail("reinstatement_context_changed");
 const next=structuredClone(r.roster),g=next.groups.find(x=>x.division===division&&x.franchiseKey===franchiseKey),member=g?.displacedPlayers?.find(x=>x.displacementId===input.displacementId&&x.tmidNumber===input.tmidNumber);
 if(!member||!await db.prepare("SELECT 1 AS ok FROM franchises WHERE league_id=? AND franchise_key=? AND status='active'").bind(leagueId,franchiseKey).first())fail("reinstatement_context_changed");
 const affiliation=await db.prepare("SELECT m.status,m.left_at,m.joined_at,p.membership_status,p.tm_account_id FROM season_roster_memberships m JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number WHERE m.league_id=? AND m.season_id=? AND m.franchise_key=? AND m.membership_id=? AND m.tmid_number=?").bind(leagueId,seasonId,franchiseKey,member.membershipId,member.tmidNumber).first();
 if(affiliation?.status!=="active"||affiliation.left_at!==null||affiliation.joined_at>now||affiliation.membership_status!=="active"||affiliation.tm_account_id!==member.accountId)fail("reinstatement_affiliation_changed");
 const [eligibility,moderation]=await Promise.all([readDisplacedEligibility(db,{leagueId,seasonId,division,asOf:now,policy:p,roster:r}),readModerationRestrictions(db,{leagueId,tmidNumbers:[member.tmidNumber],asOf:now})]);
 const e=eligibility.find(x=>x.displacementId===member.displacementId&&x.tmidNumber===member.tmidNumber);
 if(e?.eligible!==true||moderation[0]?.moderationActive!==false||!pos(e.reviewEffectiveAt))fail("reinstatement_clearance_required");
 if(automatic&&!await db.prepare("SELECT 1 AS ok FROM competition_displaced_eligibility_reviews WHERE displacement_id=? AND effective_at=? AND actor_tmid_number=?").bind(member.displacementId,e.reviewEffectiveAt,actorTmidNumber).first())fail("reinstatement_source_reviewer_changed");
 const checkpoint=await db.prepare("SELECT * FROM competition_reinstatement_clearances WHERE displacement_id=? AND league_id=?").bind(member.displacementId,leagueId).first();
 return {p,r,next,g,member,e,rule,checkpoint};
}
// A staff-observed first dual-clearance checkpoint is immutable. Later
// restrictions block return, but do not silently restart the grace clock.
export async function recordReinstatementClearance(db,args,{now=Math.floor(Date.now()/1000)}={}){return recordClearance(db,args,now,false);}
async function recordClearance(db,args,now,automatic){
 const c=await context(db,args,now,automatic),{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(c.checkpoint)return {displacementId:c.member.displacementId,clearedAt:c.checkpoint.cleared_at,graceDeadline:c.checkpoint.grace_deadline};
 const deadline=c.rule.graceSeconds===null?null:now+c.rule.graceSeconds;
 await db.prepare("INSERT INTO competition_reinstatement_clearances(displacement_id,league_id,season_id,division,franchise_key,tmid_number,policy_revision,roster_revision,personal_review_at,cleared_at,grace_deadline,expected_generation,actor_tmid_number,reason,execution_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(c.member.displacementId,leagueId,seasonId,division,franchiseKey,c.member.tmidNumber,c.p.revision,c.r.revision,c.e.reviewEffectiveAt,now,deadline,input.expectedGeneration,actorTmidNumber,input.reason.trim(),automatic?"automatic":"staff").run();
 return {displacementId:c.member.displacementId,clearedAt:now,graceDeadline:deadline};
}
export async function reinstateDisplacedPlayer(db,args,{now=Math.floor(Date.now()/1000)}={}){return reinstate(db,args,now,false);}
async function reinstate(db,args,now,automatic){
 const c=await context(db,args,now,automatic),{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(automatic&&c.rule.returnMode!=="automatic_vacancy")fail("reinstatement_automatic_disabled");
 if(!c.checkpoint||c.checkpoint.cleared_at>now)fail("reinstatement_checkpoint_required");
 if(c.p.policy.slotInheritance?.usage!=="inherit_slot"||c.r.effectiveAt>=now)fail("reinstatement_context_changed");
 const slot=automatic?(c.g.slots??[]).filter(x=>x.membershipId===null).sort((a,b)=>Number(b.slotKey===c.member.slotKey)-Number(a.slotKey===c.member.slotKey)||a.slotKey.localeCompare(b.slotKey))[0]:c.g.slots?.find(x=>x.slotKey===input.slotKey);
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
 const audit=db.prepare("INSERT INTO competition_roster_reinstatements(displacement_id,league_id,season_id,division,franchise_key,tmid_number,slot_key,membership_id,policy_revision,previous_roster_revision,new_roster_revision,personal_review_at,effective_at,expected_generation,actor_tmid_number,reason,execution_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(c.member.displacementId,leagueId,seasonId,division,franchiseKey,member.tmidNumber,slot.slotKey,member.membershipId,c.p.revision,c.r.revision,revision,c.e.reviewEffectiveAt,now,input.expectedGeneration,actorTmidNumber,input.reason.trim(),automatic?"automatic":"staff");
 const write=db.prepare("INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at,execution_mode) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,revision,now,c.p.revision,JSON.stringify(c.next),actorTmidNumber,input.reason.trim(),now,automatic?"automatic":"staff");
 const review=db.prepare("INSERT INTO competition_eligibility_reviews(league_id,season_id,division,franchise_key,slot_key,epoch_revision,effective_at,policy_revision,roster_revision,reviewed_tmid_number,decision,eligible_from,eligible_through,actor_tmid_number,reason,source_reference,recorded_at,execution_mode) VALUES(?,?,?,?,?,?,?,?,?,?,'window',?,?,?,?,?,?,?)").bind(leagueId,seasonId,division,franchiseKey,slot.slotKey,epoch.epoch,now,c.p.revision,revision,member.tmidNumber,c.e.eligibleFrom,c.e.eligibleThrough,actorTmidNumber,input.reason.trim(),"Displaced eligibility "+c.member.displacementId+" @ "+c.e.reviewEffectiveAt,now,automatic?"automatic":"staff");
 await db.batch([audit,write,review]);
 return {displacementId:c.member.displacementId,tmidNumber:member.tmidNumber,slotKey:slot.slotKey,rosterRevision:revision,effectiveAt:now};
}


// Scheduled, opt-in system execution. Existing NOT NULL human FKs identify
// the original personal eligibility reviewer, not the automatic executor.
export async function processAutomaticReinstatements(env,db,leagueId,{now=Math.floor(Date.now()/1000),limit=6}={}){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.ZENITH_AUTO_REINSTATEMENT_ENABLED!=="true"||!db)return {examined:0,checkpoints:0,reinstated:0,deferred:0};
 if(!pos(now)||!pos(limit)||limit>20)fail("invalid_reinstatement_batch");
 const rows=(await db.prepare(`SELECT d.*,e.actor_tmid_number AS source_actor,p.revision AS current_policy_revision,r.revision AS current_roster_revision,
 COALESCE(a.attempt_count,0) AS attempts
 FROM competition_roster_displacements d
 JOIN seasons s ON s.league_id=d.league_id AND s.season_id=d.season_id
 JOIN season_competition_policies p ON p.league_id=d.league_id AND p.season_id=d.season_id AND p.revision=(SELECT revision FROM season_competition_policies WHERE league_id=d.league_id AND season_id=d.season_id AND effective_at<=? ORDER BY effective_at DESC LIMIT 1)
 JOIN season_division_rosters r ON r.league_id=d.league_id AND r.season_id=d.season_id AND r.revision=(SELECT revision FROM season_division_rosters WHERE league_id=d.league_id AND season_id=d.season_id AND effective_at<=? ORDER BY effective_at DESC LIMIT 1)
 JOIN competition_displaced_eligibility_reviews e ON e.displacement_id=d.transaction_id AND e.effective_at=(SELECT MAX(effective_at) FROM competition_displaced_eligibility_reviews WHERE displacement_id=d.transaction_id AND effective_at<=?)
 LEFT JOIN competition_reinstatement_clearances q ON q.displacement_id=d.transaction_id
 LEFT JOIN reinstatement_automatic_attempts a ON a.displacement_id=d.transaction_id
 WHERE d.league_id=? AND s.status='active' AND (s.ends_at IS NULL OR s.ends_at>?)
 AND r.policy_revision=p.revision AND e.policy_revision=p.revision AND e.decision='window'
 AND COALESCE(a.next_attempt_at,0)<=?
 AND NOT EXISTS(SELECT 1 FROM competition_roster_reinstatements z WHERE z.displacement_id=d.transaction_id)
 AND json_extract(p.policy_json,'$.rosterManagement.reinstatement.returnMode') IN('automatic_vacancy','staff_reviewed')
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(g.value,'$.displacedPlayers') x WHERE json_extract(g.value,'$.division')=d.division AND json_extract(g.value,'$.franchiseKey')=d.franchise_key AND json_extract(x.value,'$.displacementId')=d.transaction_id AND (q.displacement_id IS NULL OR (json_extract(p.policy_json,'$.rosterManagement.reinstatement.returnMode')='automatic_vacancy' AND EXISTS(SELECT 1 FROM json_each(g.value,'$.slots') z WHERE json_type(z.value,'$.membershipId')='null'))))
 ORDER BY COALESCE(a.next_attempt_at,0),d.effective_at,d.transaction_id LIMIT ?`).bind(now,now,now,leagueId,now,now,limit).all()).results??[];
 let checkpoints=0,reinstated=0,deferred=0;
 for(const x of rows){
  try{
   const p=await getSeasonCompetitionPolicy(db,leagueId,x.season_id,now),r=await getSeasonDivisionRoster(db,leagueId,x.season_id,now);
   const args={leagueId,seasonId:x.season_id,division:x.division,franchiseKey:x.franchise_key,actorTmidNumber:x.source_actor,input:{confirm:true,displacementId:x.transaction_id,tmidNumber:x.displaced_tmid_number,expectedPolicyRevision:p?.revision,expectedRosterRevision:r?.revision,expectedGeneration:await generation(db,leagueId),reason:"Automatic reinstatement from reviewed personal eligibility"}};
   const current=await context(db,args,now,true);
   if(!current.checkpoint){await recordClearance(db,args,now,true);checkpoints++;}
   if(current.rule.returnMode==="automatic_vacancy"&&current.g.slots?.some(z=>z.membershipId===null)){
    args.input.expectedGeneration=await generation(db,leagueId);
    await reinstate(db,args,now,true);reinstated++;
   }
  }catch(error){
   const message=String(error?.message??"");
   const capCode=message.match(/\b(salary_cap_(?:invalid_roster|historical_write_blocked|snapshot_required|exceeded|salary_missing))\b/)?.[1];
    const code=capCode??(/^reinstatement_[a-z_]+$/.test(message)||message==="league_admin_required"?message:"reinstatement_retry_required");
   const delay=Math.min(3600,300*2**Math.min(4,x.attempts));
   await db.prepare("INSERT INTO reinstatement_automatic_attempts(displacement_id,attempt_count,next_attempt_at,last_code) VALUES(?,1,?,?) ON CONFLICT(displacement_id) DO UPDATE SET attempt_count=attempt_count+1,next_attempt_at=MAX(next_attempt_at,excluded.next_attempt_at),last_code=excluded.last_code").bind(x.transaction_id,now+delay,code).run();deferred++;
  }
 }
 return {examined:rows.length,checkpoints,reinstated,deferred};
}
