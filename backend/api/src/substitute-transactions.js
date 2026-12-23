import {readEligibility} from "./competition-eligibility.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
const fail=code=>{throw Error(code)};
const key=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(v);
const pos=v=>Number.isSafeInteger(v)&&v>0;
const note=v=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=500;
const clock=()=>Math.floor(Date.now()/1000);
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export function resolveSubstituteTerm({rule,now,seasonEnd,calendar,roundKey,customExpiresAt,match=null}){
 if(!pos(now)||!pos(seasonEnd)||seasonEnd<=now||!rule)fail("substitute_term_unconfigured");
 if(rule.signingWindows!==null&&!rule.signingWindows.some(w=>w.startsAt<=now&&now<w.endsAt))fail("substitute_signing_window_closed");
 if(rule.duration==="season")return {duration:"season",expiresAt:seasonEnd,calendarRevision:null,roundKey:null};
 if(rule.duration==="custom"){
  if(!pos(customExpiresAt)||customExpiresAt<=now||customExpiresAt>seasonEnd)fail("invalid_substitute_expiration");
  return {duration:"custom",expiresAt:customExpiresAt,calendarRevision:null,roundKey:null};
 }
 if(rule.duration==="week"){
  const week=calendar?.config?.weeks?.find(w=>w.key===roundKey&&["regular","playoffs","event"].includes(w.kind)&&w.startsAt<=now&&now<w.endsAt);
  if(!week||!pos(calendar.revision)||week.endsAt>seasonEnd)fail("substitute_match_week_unconfirmed");
  return {duration:"week",expiresAt:week.endsAt,calendarRevision:calendar.revision,roundKey:week.key};
 }
 if(rule.duration==="match"){
  if(!match||!key(match.matchId)||!Number.isSafeInteger(match.scheduleVersion)||match.scheduleVersion<0||!key(match.roundKey)||!pos(match.scheduledStartAt)||match.scheduledStartAt<=now||!pos(customExpiresAt)||customExpiresAt<=match.scheduledStartAt||customExpiresAt>seasonEnd)fail("substitute_match_term_unconfirmed");
  return {duration:"match",expiresAt:customExpiresAt,calendarRevision:null,roundKey:match.roundKey,matchId:match.matchId,scheduleVersion:match.scheduleVersion};
 }
 fail("substitute_term_unconfigured");
}
export function isSubstituteTermExpired(player,asOf){
 return pos(player?.signing?.expiresAt)&&player.signing.expiresAt<=asOf;
}
async function authority(db,{leagueId,seasonId,division,franchiseKey,actorTmidNumber,rule,now}){
 if(await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())return;
 if(rule.staffApprovalRequired||!rule.leadershipRoles.length)fail("substitute_authority_required");
 if(!await db.prepare("SELECT 1 AS ok FROM franchise_staff_assignments WHERE league_id=? AND franchise_key=? AND tmid_number=? AND status='active' AND starts_at<=? AND (ends_at IS NULL OR ends_at>?) AND position IN (SELECT value FROM json_each(?)) AND (position<>'captain' OR (captain_season_id=? AND captain_division=?))").bind(leagueId,franchiseKey,actorTmidNumber,now,now,JSON.stringify(rule.leadershipRoles),seasonId,division).first())fail("substitute_authority_required");
}
async function context(db,args,now){
 const {leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(![leagueId,seasonId,division,franchiseKey,input?.slotKey].every(key)||!pos(actorTmidNumber)||input.confirm!==true||!note(input.reason)||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_substitute_transaction");
 if(await gen(db,leagueId)!==input.expectedGeneration)fail("substitute_context_changed");
 const [policy,roster,latest,season]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId),db.prepare("SELECT status,starts_at,ends_at FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first()]);
 const rule=policy?.policy.rosterManagement?.transactions,cap=policy?.policy.rosterManagement?.substituteCapacity?.[division];
 if(!rule||!Number.isSafeInteger(cap)||!policy.policy.divisions.includes(division))fail("substitute_policy_unconfigured");
 if(!season||!["registration","active"].includes(season.status)||!await db.prepare("SELECT 1 AS ok FROM franchises WHERE league_id=? AND franchise_key=? AND status='active'").bind(leagueId,franchiseKey).first())fail("substitute_scope_inactive");
 if(!roster||roster.policyRevision!==policy.revision||policy.revision!==input.expectedPolicyRevision||roster.revision!==input.expectedRosterRevision||latest?.revision!==roster.revision||roster.effectiveAt>=now)fail("substitute_context_changed");
 await authority(db,{...args,rule,now});
 const next=structuredClone(roster.roster),group=next.groups.find(g=>g.division===division&&g.franchiseKey===franchiseKey);
 if(!group||!Array.isArray(group.slots)||!Array.isArray(group.substituteSlots)||!Array.isArray(group.substitutePlayers)||group.substituteSlots.length>cap)fail("substitute_roster_unconfirmed");
 const slot=group.substituteSlots.find(s=>s.slotKey===input.slotKey);
 if(!slot)fail("substitute_slot_not_found");
 return {policy,roster,rule,cap,season,next,group,slot};
}
async function commit(db,args,c,{action,member,tmid,term,now,transactionId,changes,promoted=null,activeSlotKey=null}){
 const {leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args,revision=c.roster.revision+1;
 const amendment=action==="extend"||action==="swap";
 const table=amendment?"competition_substitute_amendments":"competition_substitute_transactions";
 const audit=db.prepare("INSERT INTO "+table+"(transaction_id,league_id,season_id,division,franchise_key,action,membership_id,tmid_number,slot_key,policy_revision,previous_roster_revision,new_roster_revision,expected_generation,effective_at,expires_at,calendar_revision,round_key,actor_tmid_number,reason,match_id,schedule_version"+(amendment?",active_slot_key,promoted_tmid_number,promoted_membership_id":"")+") VALUES("+Array(amendment?24:21).fill("?").join(",")+")").bind(transactionId,leagueId,seasonId,division,franchiseKey,action,member,tmid,input.slotKey,c.policy.revision,c.roster.revision,revision,input.expectedGeneration,now,term?.expiresAt??null,term?.calendarRevision??null,term?.roundKey??null,actorTmidNumber,input.reason.trim(),term?.matchId??null,term?.scheduleVersion??null,...(amendment?[activeSlotKey,promoted?.tmidNumber??null,promoted?.membershipId??null]:[]));
 const write=db.prepare("INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,revision,now,c.policy.revision,JSON.stringify(c.next),actorTmidNumber,input.reason.trim(),now);
 // Journal guard, affiliation and frozen roster commit together; any error rolls back.
 await db.batch([audit,...changes,write]);
 return {transactionId,action,rosterRevision:revision,tmidNumber:tmid,slotKey:input.slotKey,effectiveAt:now,expiresAt:term?.expiresAt??null,...(promoted?{promotedTmidNumber:promoted.tmidNumber,activeSlotKey}:{}),...(term?.matchId?{matchId:term.matchId,scheduleVersion:term.scheduleVersion}:{})};
}
async function signingTerm(db,args,c,now){
 const {leagueId,seasonId,division,franchiseKey,input}=args;
 let calendar=null,match=null;
 if(c.rule.duration==="week"){
  const row=await db.prepare("SELECT revision,config_json FROM season_calendar_revisions WHERE league_id=? AND season_id=? ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId).first();
  if(row)calendar={revision:row.revision,config:JSON.parse(row.config_json)};
  if(!key(input.roundKey)||!await db.prepare("SELECT 1 AS ok FROM matches WHERE league_id=? AND season_id=? AND division=? AND round_key=? AND status<>'cancelled' AND (home_team_key=? OR away_team_key=?) LIMIT 1").bind(leagueId,seasonId,division,input.roundKey,franchiseKey,franchiseKey).first())fail("substitute_match_week_unconfirmed");
 }
 if(c.rule.duration==="match"){
  if(!key(input.matchId)||!Number.isSafeInteger(input.expectedScheduleVersion)||input.expectedScheduleVersion<0)fail("substitute_match_term_unconfirmed");
  const m=await db.prepare("SELECT match_id,round_key,schedule_version,scheduled_start_at FROM matches m WHERE league_id=? AND match_id=? AND season_id=? AND division=? AND status='scheduled' AND schedule_version=? AND (home_team_key=? OR away_team_key=?) AND NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id)").bind(leagueId,input.matchId,seasonId,division,input.expectedScheduleVersion,franchiseKey,franchiseKey).first();
  if(!m)fail("substitute_match_term_unconfirmed");
  match={matchId:m.match_id,roundKey:m.round_key,scheduleVersion:m.schedule_version,scheduledStartAt:m.scheduled_start_at};
 }
 return resolveSubstituteTerm({rule:c.rule,now,seasonEnd:c.season.ends_at,calendar,roundKey:input.roundKey,customExpiresAt:input.expiresAt,match});
}
async function checkSigningQuota(db,args,c,now){
 const {leagueId,seasonId,division,franchiseKey}=args;
 const quota=await db.prepare("SELECT count(*) AS n,max(effective_at) AS last FROM (SELECT effective_at FROM competition_substitute_transactions WHERE league_id=? AND season_id=? AND division=? AND franchise_key=? AND action='sign' UNION ALL SELECT effective_at FROM competition_substitute_amendments WHERE league_id=? AND season_id=? AND division=? AND franchise_key=?)").bind(leagueId,seasonId,division,franchiseKey,leagueId,seasonId,division,franchiseKey).first();
 if(c.rule.maxSignings!==null&&quota.n>=c.rule.maxSignings)fail("substitute_signing_limit");
 if(c.rule.cooldownSeconds!==null&&quota.last!=null&&now-quota.last<c.rule.cooldownSeconds)fail("substitute_signing_cooldown");
}
export async function signSubstitute(db,args,{now=clock()}={}){
 const c=await context(db,args,now),{leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(!pos(input.tmidNumber)||c.cap===0)fail("invalid_substitute_signing");
 const term=await signingTerm(db,args,c,now);
 await checkSigningQuota(db,args,c,now);
 const player=await db.prepare("SELECT tmid_number,tm_name,tm_account_id,membership_status FROM player_records WHERE league_id=? AND tmid_number=?").bind(leagueId,input.tmidNumber).first();
 if(!player||player.membership_status!=="active"||!key(player.tm_account_id)||typeof player.tm_name!=="string"||!player.tm_name.trim())fail("substitute_player_unconfirmed");
 if((await readModerationRestrictions(db,{leagueId,tmidNumbers:[input.tmidNumber],asOf:now}))[0]?.moderationActive)fail("substitute_player_suspended");
 const changes=[];
 if(c.slot.membershipId!==null){
  const old=c.group.substitutePlayers.find(p=>p.membershipId===c.slot.membershipId);
  const completed=old?.signing&&await db.prepare("SELECT 1 AS ok FROM competition_substitute_completions WHERE league_id=? AND signing_transaction_id=? AND effective_at<=?").bind(leagueId,old.signing.transactionId,now).first();
  if(!old||!isSubstituteTermExpired(old,now)&&!completed)fail("substitute_slot_occupied");
  // Expired designations remain in old roster revisions, not the new roster.
  c.group.substitutePlayers=c.group.substitutePlayers.filter(p=>p.membershipId!==old.membershipId);
  changes.push(db.prepare("UPDATE season_roster_memberships SET status='ended',updated_at=? WHERE league_id=? AND season_id=? AND membership_id=? AND status='active' AND left_at=?").bind(now,leagueId,seasonId,old.membershipId,old.signing.expiresAt));
 }
 if(c.next.groups.some(g=>[...g.players,...(g.substitutePlayers??[]),...(g.displacedPlayers??[])].some(p=>p.tmidNumber===input.tmidNumber||p.accountId===player.tm_account_id)))fail("substitute_player_already_designated");
 const membership=await db.prepare("SELECT membership_id,left_at FROM season_roster_memberships WHERE league_id=? AND season_id=? AND tmid_number=? AND status='active'").bind(leagueId,seasonId,input.tmidNumber).first();
 // Do not reuse or silently take an affiliation from a different franchise.
 if(membership&&!(membership.membership_id===c.slot.membershipId&&membership.left_at!=null&&membership.left_at<=now))fail("substitute_player_already_affiliated");
 const id=crypto.randomUUID(),member=crypto.randomUUID();
 c.slot.membershipId=member;
 c.group.substitutePlayers.push({membershipId:member,tmidNumber:input.tmidNumber,accountId:player.tm_account_id,name:player.tm_name,slotKey:c.slot.slotKey,signing:{transactionId:id,startsAt:now,...term}});
 c.group.substitutePlayers.sort((a,b)=>a.tmidNumber-b.tmidNumber);
 changes.push(db.prepare("INSERT INTO season_roster_memberships(membership_id,league_id,season_id,franchise_key,tmid_number,role_key,status,joined_at,left_at,assigned_by_tmid_number,reason,created_at,updated_at) VALUES(?,?,?,?,?,'player','active',?,?,?,?,?,?)").bind(member,leagueId,seasonId,franchiseKey,input.tmidNumber,now,term.expiresAt,actorTmidNumber,input.reason.trim(),now,now));
 return commit(db,args,c,{action:"sign",member,tmid:input.tmidNumber,term,now,transactionId:id,changes});
}
export async function releaseSubstitute(db,args,{now=clock()}={}){
 const c=await context(db,args,now),{leagueId,seasonId,input}=args;
 const p=c.group.substitutePlayers.find(x=>x.membershipId===c.slot.membershipId);
 if(!p||!p.signing||!pos(input.tmidNumber)||p.tmidNumber!==input.tmidNumber||isSubstituteTermExpired(p,now))fail("substitute_not_releasable");
 const membership=await db.prepare("SELECT left_at,status FROM season_roster_memberships WHERE league_id=? AND season_id=? AND membership_id=?").bind(leagueId,seasonId,p.membershipId).first();
 if(membership?.status!=="active"||membership.left_at!==p.signing.expiresAt)fail("substitute_affiliation_changed");
 c.slot.membershipId=null;c.group.substitutePlayers=c.group.substitutePlayers.filter(x=>x.membershipId!==p.membershipId);
 const changes=[db.prepare("UPDATE season_roster_memberships SET status='ended',left_at=?,updated_at=? WHERE league_id=? AND season_id=? AND membership_id=? AND status='active'").bind(now,now,leagueId,seasonId,p.membershipId)];
 return commit(db,args,c,{action:"release",member:p.membershipId,tmid:p.tmidNumber,term:null,now,transactionId:crypto.randomUUID(),changes});
}
// Natural expiry is effective at left_at, not when the cleanup worker runs.
// Only signings created by this service can be ended here. No roster revision
// is rewritten, and existing competitive history is retained.
export async function expireSubstituteAffiliations(db,leagueId,{now=clock()}={}){
 if(!db)return {ended:0};
 const w=await db.prepare("UPDATE season_roster_memberships SET status='ended',updated_at=? WHERE membership_id IN (SELECT m.membership_id FROM season_roster_memberships m JOIN (SELECT league_id,season_id,membership_id,expires_at FROM competition_substitute_transactions WHERE action='sign' UNION SELECT league_id,season_id,membership_id,expires_at FROM competition_substitute_amendments) t ON t.league_id=m.league_id AND t.season_id=m.season_id AND t.membership_id=m.membership_id AND t.expires_at=m.left_at WHERE m.league_id=? AND m.status='active' AND m.left_at<=? ORDER BY m.left_at,m.membership_id LIMIT 40)").bind(now,leagueId,now).run();
 return {ended:Number(w.meta?.changes??0)};
}

async function confirmedAffiliation(db,args,p,expiresAt){
 const m=await db.prepare("SELECT status,left_at,tmid_number,franchise_key FROM season_roster_memberships WHERE league_id=? AND season_id=? AND membership_id=?").bind(args.leagueId,args.seasonId,p.membershipId).first();
 if(m?.status!=="active"||m.left_at!==expiresAt||m.tmid_number!==p.tmidNumber||m.franchise_key!==args.franchiseKey)fail("substitute_affiliation_changed");
 const player=await db.prepare("SELECT membership_status,tm_account_id FROM player_records WHERE league_id=? AND tmid_number=?").bind(args.leagueId,p.tmidNumber).first();
 if(player?.membership_status!=="active"||player.tm_account_id!==p.accountId)fail("substitute_player_unconfirmed");
}
export async function extendSubstitute(db,args,{now=clock()}={}){
 const c=await context(db,args,now),{leagueId,seasonId,input}=args;
 if(c.rule.allowExtensions!==true)fail("substitute_extensions_disabled");
 const p=c.group.substitutePlayers.find(x=>x.membershipId===c.slot.membershipId);
 if(!p?.signing||p.tmidNumber!==input.tmidNumber||isSubstituteTermExpired(p,now))fail("substitute_not_extendable");
 await confirmedAffiliation(db,args,p,p.signing.expiresAt);
 if((await readModerationRestrictions(db,{leagueId,tmidNumbers:[p.tmidNumber],asOf:now}))[0]?.moderationActive)fail("substitute_player_suspended");
 const term=await signingTerm(db,args,c,now);
 if(term.duration!==p.signing.duration||term.expiresAt<=p.signing.expiresAt||term.matchId!==p.signing.matchId||term.scheduleVersion!==p.signing.scheduleVersion||term.roundKey!==p.signing.roundKey)fail("substitute_extension_term_changed");
 await checkSigningQuota(db,args,c,now);
 const id=crypto.randomUUID();
 p.signing={...p.signing,...term,transactionId:id,originalTransactionId:p.signing.originalTransactionId??p.signing.transactionId};
 const changes=[db.prepare("UPDATE season_roster_memberships SET left_at=?,updated_at=? WHERE league_id=? AND season_id=? AND membership_id=?").bind(term.expiresAt,now,leagueId,seasonId,p.membershipId)];
 return commit(db,args,c,{action:"extend",member:p.membershipId,tmid:p.tmidNumber,term,now,transactionId:id,changes});
}
export async function swapActiveAndSubstitute(db,args,{now=clock()}={}){
 const c=await context(db,args,now),{leagueId,seasonId,division,franchiseKey,input}=args;
 if(c.rule.allowSwaps!==true)fail("substitute_swaps_disabled");
 // A fresh allowance on each swap could be farmed indefinitely. Until a
 // separate reviewed reset policy exists, swaps require inherited usage.
 if(c.policy.policy.slotInheritance?.usage!=="inherit_slot")fail("substitute_swap_usage_policy_unconfirmed");
 if(!["inherit_slot","recalculate"].includes(c.policy.policy.slotInheritance?.eligibility))fail("substitute_swap_eligibility_policy_unconfirmed");
 if(input.attestDemotionTerm!==true||!key(input.activeSlotKey)||!pos(input.activeTmidNumber)||!pos(input.tmidNumber))fail("invalid_substitute_swap");
 const activeSlot=c.group.slots.find(x=>x.slotKey===input.activeSlotKey);
 const active=c.group.players.find(x=>x.membershipId===activeSlot?.membershipId);
 const sub=c.group.substitutePlayers.find(x=>x.membershipId===c.slot.membershipId);
 if(!active||!sub?.signing||active.tmidNumber!==input.activeTmidNumber||sub.tmidNumber!==input.tmidNumber||isSubstituteTermExpired(sub,now))fail("substitute_swap_occupants_changed");
 await confirmedAffiliation(db,args,active,null);await confirmedAffiliation(db,args,sub,sub.signing.expiresAt);
 const restrictions=await readModerationRestrictions(db,{leagueId,tmidNumbers:[active.tmidNumber,sub.tmidNumber],asOf:now});
 if(restrictions.some(x=>x.moderationActive))fail("substitute_player_suspended");
 const eligibility=await readEligibility(db,{leagueId,seasonId,division,asOf:now});
 if(eligibility.rows.find(x=>x.tmidNumber===active.tmidNumber&&x.franchiseKey===franchiseKey&&x.slotKey===active.slotKey)?.eligible!==true)fail("substitute_swap_active_eligibility_unconfirmed");
 const term=await signingTerm(db,args,c,now);
 await checkSigningQuota(db,args,c,now);
 const id=crypto.randomUUID(),promoted={...sub,slotKey:activeSlot.slotKey};
 delete promoted.signing;
 const demoted={...active,slotKey:c.slot.slotKey,signing:{transactionId:id,startsAt:now,...term}};
 activeSlot.membershipId=sub.membershipId;c.slot.membershipId=active.membershipId;
 c.group.players=c.group.players.map(x=>x.membershipId===active.membershipId?promoted:x).sort((a,b)=>a.tmidNumber-b.tmidNumber);
 c.group.substitutePlayers=c.group.substitutePlayers.map(x=>x.membershipId===sub.membershipId?demoted:x).sort((a,b)=>a.tmidNumber-b.tmidNumber);
 const changes=[
  db.prepare("UPDATE season_roster_memberships SET left_at=NULL,updated_at=? WHERE league_id=? AND season_id=? AND membership_id=?").bind(now,leagueId,seasonId,sub.membershipId),
  db.prepare("UPDATE season_roster_memberships SET left_at=?,updated_at=? WHERE league_id=? AND season_id=? AND membership_id=?").bind(term.expiresAt,now,leagueId,seasonId,active.membershipId)
 ];
 return commit(db,args,c,{action:"swap",member:active.membershipId,tmid:active.tmidNumber,term,now,transactionId:id,changes,promoted:sub,activeSlotKey:activeSlot.slotKey});
}

// Term scope is a necessary condition, never sufficient match clearance.
// The caller must separately verify current fixture, roster and permissions.
export function substituteTermAllowsMatch(signing,match){
 if(!signing||!match||!pos(signing.startsAt)||!pos(signing.expiresAt)||!pos(match.scheduledStartAt)||match.scheduledStartAt<signing.startsAt||match.scheduledStartAt>=signing.expiresAt)return false;
 if(signing.duration==="season"||signing.duration==="custom")return true;
 if(signing.duration==="week")return key(signing.roundKey)&&signing.roundKey===match.roundKey;
 if(signing.duration==="match")return key(signing.matchId)&&signing.matchId===match.matchId&&Number.isSafeInteger(signing.scheduleVersion)&&signing.scheduleVersion===match.scheduleVersion&&signing.roundKey===match.roundKey;
 return false;
}
