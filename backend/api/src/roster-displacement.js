import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readEligibility} from "./competition-eligibility.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
const fail=code=>{throw Error(code)};
const pos=x=>Number.isSafeInteger(x)&&x>0;
const text=x=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=500;
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export async function permanentlyReplaceSuspendedPlayer(db,{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input},{now=Math.floor(Date.now()/1000)}={}){
 if(![leagueId,seasonId,division,franchiseKey,input?.activeSlotKey,input?.substituteSlotKey,input?.reason].every(text)||!pos(actorTmidNumber)||!pos(now)||input.confirm!==true||input.attestReplacementEligibility!==true||!pos(input.displacedTmidNumber)||!pos(input.replacementTmidNumber)||!pos(input.expectedRosterRevision)||!pos(input.expectedPolicyRevision)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_roster_displacement");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(await generation(db,leagueId)!==input.expectedGeneration)fail("roster_displacement_context_changed");
 const [p,r,latest,season]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId),db.prepare("SELECT status,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first()]);
 const rule=p?.policy.rosterManagement;
 if(rule?.reinstatement?.allowPermanentReplacement!==true||rule.suspensionCapacityRelief!==true||p.policy.slotInheritance?.usage!=="inherit_slot"||!["inherit_slot","recalculate"].includes(p.policy.slotInheritance?.eligibility))fail("roster_displacement_policy_unconfirmed");
 if(season?.status!=="active"||season.ends_at!=null&&season.ends_at<=now||!await db.prepare("SELECT 1 AS ok FROM franchises WHERE league_id=? AND franchise_key=? AND status='active'").bind(leagueId,franchiseKey).first()||!r||r.policyRevision!==p.revision||p.revision!==input.expectedPolicyRevision||r.revision!==input.expectedRosterRevision||latest?.revision!==r.revision||r.effectiveAt>=now)fail("roster_displacement_context_changed");
 const next=structuredClone(r.roster),g=next.groups.find(x=>x.division===division&&x.franchiseKey===franchiseKey);
 const a=g?.slots?.find(x=>x.slotKey===input.activeSlotKey),b=g?.substituteSlots?.find(x=>x.slotKey===input.substituteSlotKey);
 const old=g?.players.find(x=>x.membershipId===a?.membershipId),sub=g?.substitutePlayers?.find(x=>x.membershipId===b?.membershipId);
 if(!old||!sub?.signing||old.tmidNumber!==input.displacedTmidNumber||sub.tmidNumber!==input.replacementTmidNumber||sub.signing.expiresAt<=now||sub.signing.startsAt>now||g.displacedPlayers?.some(x=>x.tmidNumber===old.tmidNumber||x.tmidNumber===sub.tmidNumber))fail("roster_displacement_occupants_changed");
 const [eligibility,moderation]=await Promise.all([readEligibility(db,{leagueId,seasonId,division,asOf:now}),readModerationRestrictions(db,{leagueId,tmidNumbers:[old.tmidNumber,sub.tmidNumber],asOf:now})]);
 const e=eligibility.rows.find(x=>x.tmidNumber===old.tmidNumber&&x.franchiseKey===franchiseKey&&x.slotKey===a.slotKey);
 if(eligibility.policyRevision!==p.revision||eligibility.rosterRevision!==r.revision||!(e?.eligible===false||moderation.find(x=>x.tmidNumber===old.tmidNumber)?.moderationActive===true))fail("roster_displacement_suspension_unconfirmed");
 if(moderation.find(x=>x.tmidNumber===sub.tmidNumber)?.moderationActive!==false)fail("roster_displacement_replacement_suspended");
 for(const [player,expiry] of [[old,null],[sub,sub.signing.expiresAt]]){
  const m=await db.prepare("SELECT m.status,m.left_at,m.joined_at,p.membership_status,p.tm_account_id FROM season_roster_memberships m JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number WHERE m.league_id=? AND m.season_id=? AND m.franchise_key=? AND m.membership_id=? AND m.tmid_number=?").bind(leagueId,seasonId,franchiseKey,player.membershipId,player.tmidNumber).first();
  if(m?.status!=="active"||m.left_at!==expiry||m.joined_at>now||m.membership_status!=="active"||m.tm_account_id!==player.accountId)fail("roster_displacement_affiliation_changed");
 }
 const id=crypto.randomUUID(),revision=r.revision+1,promoted={...sub,slotKey:a.slotKey};delete promoted.signing;
 a.membershipId=sub.membershipId;b.membershipId=null;
 g.players=g.players.map(x=>x.membershipId===old.membershipId?promoted:x).sort((x,y)=>x.tmidNumber-y.tmidNumber);
 g.substitutePlayers=g.substitutePlayers.filter(x=>x.membershipId!==sub.membershipId);
 g.displacedPlayers=[...(g.displacedPlayers??[]),{...old,displacedAt:now,displacementId:id}].sort((x,y)=>x.tmidNumber-y.tmidNumber);
 const audit=db.prepare("INSERT INTO competition_roster_displacements(transaction_id,league_id,season_id,division,franchise_key,active_slot_key,substitute_slot_key,displaced_membership_id,replacement_membership_id,displaced_tmid_number,replacement_tmid_number,policy_revision,previous_roster_revision,new_roster_revision,expected_generation,effective_at,actor_tmid_number,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,leagueId,seasonId,division,franchiseKey,a.slotKey,b.slotKey,old.membershipId,sub.membershipId,old.tmidNumber,sub.tmidNumber,p.revision,r.revision,revision,input.expectedGeneration,now,actorTmidNumber,input.reason.trim());
 const promote=db.prepare("UPDATE season_roster_memberships SET left_at=NULL,updated_at=? WHERE league_id=? AND season_id=? AND membership_id=?").bind(now,leagueId,seasonId,sub.membershipId);
 const write=db.prepare("INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,revision,now,p.revision,JSON.stringify(next),actorTmidNumber,input.reason.trim(),now);
 await db.batch([audit,promote,write]);
 return {transactionId:id,rosterRevision:revision,displacedTmidNumber:old.tmidNumber,replacementTmidNumber:sub.tmidNumber,activeSlotKey:a.slotKey,effectiveAt:now};
}
