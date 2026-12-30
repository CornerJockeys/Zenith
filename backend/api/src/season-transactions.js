import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {assessSalaryCap} from "./roster-salary-cap.js";
import {easternSalaryCutoff} from "./weekly-salary-snapshot.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
import {requireRosterActivityAuthority} from "./roster-activity.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const nonneg=x=>Number.isSafeInteger(x)&&x>=0;
const fail=x=>{throw Error(x)};
const clock=()=>Math.floor(Date.now()/1000);
const generation=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
export async function readTransactionWindow(db,leagueId,seasonId,now=clock()){
 if(![leagueId,seasonId].every(key)||!await db.prepare("SELECT 1 AS ok FROM seasons WHERE league_id=? AND season_id=?").bind(leagueId,seasonId).first())fail("transaction_season_not_found");
 const r=await db.prepare("SELECT * FROM season_transaction_windows WHERE league_id=? AND season_id=? ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId).first();
 return {revision:r?.revision??0,startsAt:r?.starts_at??null,endsAt:r?.ends_at??null,open:!!r&&r.starts_at!==null&&r.starts_at<=now&&now<r.ends_at};
}
export async function recordTransactionWindow(db,{leagueId,seasonId,actorTmidNumber,input},{now=clock()}={}){
 if(![leagueId,seasonId].every(key)||!pos(actorTmidNumber)||input?.confirm!==true||!nonneg(input.expectedRevision)||!["lock","schedule"].includes(input.action))fail("invalid_transaction_window");
 const old=await readTransactionWindow(db,leagueId,seasonId,now);
 if(old.revision!==input.expectedRevision)fail("transaction_window_conflict");
 let startsAt=null,endsAt=null;
 if(input.action==="schedule"){
  startsAt=easternSalaryCutoff(input.startLocal);endsAt=easternSalaryCutoff(input.endLocal);
  if(endsAt<=startsAt||endsAt<=now)fail("invalid_transaction_window");
 }
 try{await db.prepare("INSERT INTO season_transaction_windows(league_id,season_id,revision,starts_at,ends_at,actor_tmid_number,recorded_at) VALUES(?,?,?,?,?,?,?)").bind(leagueId,seasonId,old.revision+1,startsAt,endsAt,actorTmidNumber,now).run();}
 catch(e){if(/transaction_window_conflict|UNIQUE constraint/.test(String(e?.message)))fail("transaction_window_conflict");throw e;}
 return readTransactionWindow(db,leagueId,seasonId,now);
}
function groupPlayers(g){return [...(g.players??[]),...(g.substitutePlayers??[]),...(g.displacedPlayers??[]),...(g.inactivePlayers??[])];}
export function projectPlayerTransaction(roster,{division,franchiseKey,action,slotKey,player}){
 const next=structuredClone(roster),g=next.groups.find(x=>x.division===division&&x.franchiseKey===franchiseKey);
 const slot=g?.slots?.find(s=>s.slotKey===slotKey);
 if(!slot||!Array.isArray(g.players)||!["sign","release"].includes(action))fail("transaction_slot_unavailable");
 if(action==="sign"){
  if(slot.membershipId!==null||!pos(player?.tmidNumber)||!key(player.membershipId)||!key(player.accountId))fail("transaction_slot_unavailable");
  if(next.groups.flatMap(groupPlayers).some(p=>p.tmidNumber===player.tmidNumber||p.accountId===player.accountId||p.membershipId===player.membershipId))fail("transaction_player_affiliated");
  slot.membershipId=player.membershipId;
  g.players.push({...player,slotKey});g.players.sort((a,b)=>a.tmidNumber-b.tmidNumber);
 }else{
  const p=g.players.find(x=>x.membershipId===slot.membershipId&&x.tmidNumber===player?.tmidNumber);
  if(!p)fail("transaction_slot_unavailable");
  g.players=g.players.filter(x=>x.membershipId!==p.membershipId);slot.membershipId=null;player=p;
 }
 return {next,group:g,player};
}
async function capFor(db,{leagueId,seasonId,division},group,now,policy){
 const rule=policy?.salaryCap?.divisions?.[division];
 const cal=await db.prepare("SELECT revision FROM season_calendar_revisions WHERE league_id=? AND season_id=? ORDER BY revision DESC LIMIT 1").bind(leagueId,seasonId).first();
 const snapshots=cal?(await db.prepare("SELECT week_key FROM weekly_salary_snapshots WHERE league_id=? AND season_id=? AND calendar_revision=? AND week_starts_at<=? AND week_ends_at>? AND created_at<=?").bind(leagueId,seasonId,cal.revision,now,now,now).all()).results??[]:[];
 if(snapshots.length!==1)return {status:"unknown",issues:["salary_snapshot_missing"],main:null,substitutes:null};
 const ids=groupPlayers(group).map(p=>p.tmidNumber);
 const salaries=(await db.prepare("SELECT e.tmid_number AS tmidNumber,h.revision AS salaryRevision,h.salary_half_units AS salaryHalfUnits FROM weekly_salary_snapshot_entries e JOIN player_salary_history h ON h.league_id=e.league_id AND h.season_id=e.season_id AND h.tmid_number=e.tmid_number AND h.revision=e.salary_revision WHERE e.league_id=? AND e.season_id=? AND e.calendar_revision=? AND e.week_key=? AND e.tmid_number IN(SELECT value FROM json_each(?))").bind(leagueId,seasonId,cal.revision,snapshots[0].week_key,JSON.stringify(ids)).all()).results??[];
 return assessSalaryCap({rule,group,salaries});
}
async function context(db,scope,now){
 const {leagueId,seasonId,franchiseKey,actorTmidNumber}=scope;
 if(![leagueId,seasonId,franchiseKey].every(key)||!pos(actorTmidNumber))fail("invalid_transaction");
 await requireRosterActivityAuthority(db,scope,now);
 const [window,policy,roster,latest,gen]=await Promise.all([readTransactionWindow(db,leagueId,seasonId,now),getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId),generation(db,leagueId)]);
 const active=await db.prepare("SELECT 1 AS ok FROM seasons s JOIN franchises f ON f.league_id=s.league_id WHERE s.league_id=? AND s.season_id=? AND s.status IN('registration','active') AND f.franchise_key=? AND f.status='active'").bind(leagueId,seasonId,franchiseKey).first();
 if(!active)fail("transaction_scope_inactive");
 const ready=!!policy&&!!roster&&roster.policyRevision===policy.revision&&latest?.revision===roster.revision&&roster.effectiveAt<now;
 return {window,policy,roster,gen,ready};
}
export async function readPlayerTransactions(db,scope,{search="",now=clock()}={}){
 const c=await context(db,scope,now),{leagueId,seasonId,franchiseKey}=scope;
 if(typeof search!=="string"||search.length>80)fail("invalid_transaction");
 const groups=[];
 for(const g of c.roster?.roster.groups??[]){
  if(g.franchiseKey!==franchiseKey)continue;
  const rule=c.policy?.policy.salaryCap?.divisions?.[g.division];
  groups.push({division:g.division,slots:g.slots??[],players:g.players??[],cap:await capFor(db,{leagueId,seasonId,division:g.division},g,now,c.policy?.policy),capEnforced:rule?.enforcement==="roster_transactions"});
 }
 const term="%"+search.trim().replace(/[\\%_]/g,"\\$&")+"%";
 const candidates=(await db.prepare("SELECT p.tmid_number AS tmidNumber,p.tm_name AS name FROM season_registrations r JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number WHERE r.league_id=? AND r.season_id=? AND r.status='active' AND p.membership_status='active' AND (p.tm_name LIKE ? ESCAPE '\\' OR CAST(p.tmid_number AS TEXT) LIKE ? ESCAPE '\\') AND NOT EXISTS(SELECT 1 FROM season_roster_memberships m WHERE m.league_id=p.league_id AND m.season_id=r.season_id AND m.tmid_number=p.tmid_number AND m.status='active' AND (m.left_at IS NULL OR m.left_at>?)) ORDER BY p.tm_name LIMIT 50").bind(leagueId,seasonId,term,term,now).all()).results??[];
 const history=(await db.prepare("SELECT transaction_id AS id,action,tmid_number AS tmidNumber,division,effective_at AS effectiveAt,reason FROM season_player_transactions WHERE league_id=? AND season_id=? AND franchise_key=? ORDER BY effective_at DESC LIMIT 25").bind(leagueId,seasonId,franchiseKey).all()).results??[];
 return {window:c.window,ready:c.ready,policyRevision:c.policy?.revision??null,rosterRevision:c.roster?.revision??null,generation:c.gen,groups,candidates,history};
}
export async function recordPlayerTransaction(db,scope,input,{now=clock()}={}){
 if(!input||input.confirm!==true||!key(input.requestId)||!key(input.division)||!key(input.slotKey)||!pos(input.tmidNumber)||!["sign","release"].includes(input.action)||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!pos(input.expectedWindowRevision)||!nonneg(input.expectedGeneration)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_transaction");
 const {leagueId,seasonId,franchiseKey,actorTmidNumber}=scope;
 await requireRosterActivityAuthority(db,scope,now);
 const lookup=()=>db.prepare("SELECT * FROM season_player_transactions WHERE transaction_id=?").bind(input.requestId).first();
 const receipt=r=>{
  if(r.league_id!==leagueId||r.season_id!==seasonId||r.franchise_key!==franchiseKey||r.actor_tmid_number!==actorTmidNumber||r.action!==input.action||r.tmid_number!==input.tmidNumber||r.division!==input.division||r.slot_key!==input.slotKey||r.reason!==input.reason.trim()||r.window_revision!==input.expectedWindowRevision||r.policy_revision!==input.expectedPolicyRevision||r.previous_roster_revision!==input.expectedRosterRevision||r.expected_generation!==input.expectedGeneration)fail("transaction_request_conflict");
  return {id:r.transaction_id,action:r.action,rosterRevision:r.new_roster_revision,effectiveAt:r.effective_at};
 };
 const prior=await lookup();if(prior)return receipt(prior);
 const c=await context(db,scope,now);
 if(!c.window.open)fail("transaction_window_closed");
 if(!c.ready||c.window.revision!==input.expectedWindowRevision||c.policy.revision!==input.expectedPolicyRevision||c.roster.revision!==input.expectedRosterRevision||c.gen!==input.expectedGeneration)fail("transaction_context_changed");
 if(!c.policy.policy.divisions.includes(input.division))fail("transaction_slot_unavailable");
 if(await db.prepare("SELECT 1 AS ok FROM competition_match_lineups l JOIN matches m ON m.league_id=l.league_id AND m.match_id=l.match_id WHERE l.league_id=? AND l.season_id=? AND m.status='scheduled' AND m.schedule_version=l.schedule_version AND m.scheduled_start_at>=? LIMIT 1").bind(leagueId,seasonId,now).first())fail("transaction_lineup_locked");
 let player,changes=[];
 if(input.action==="sign"){
  if(c.policy.policy.salaryCap?.divisions?.[input.division]?.enforcement!=="roster_transactions")fail("transaction_salary_cap_unconfigured");
  const p=await db.prepare("SELECT p.tm_name,p.tm_account_id FROM player_records p JOIN season_registrations r ON r.league_id=p.league_id AND r.tmid_number=p.tmid_number WHERE p.league_id=? AND p.tmid_number=? AND p.membership_status='active' AND r.season_id=? AND r.status='active'").bind(leagueId,input.tmidNumber,seasonId).first();
  if(!p||!key(p.tm_account_id)||typeof p.tm_name!=="string"||!p.tm_name.trim())fail("transaction_registration_required");
  if((await readModerationRestrictions(db,{leagueId,tmidNumbers:[input.tmidNumber],activity:"official",asOf:now}))[0]?.moderationActive!==false)fail("transaction_eligibility_unconfirmed");
  if(await db.prepare("SELECT 1 AS ok FROM season_roster_memberships m JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number WHERE m.league_id=? AND m.season_id=? AND (m.tmid_number=? OR p.tm_account_id=?) AND m.status='active' AND (m.left_at IS NULL OR m.left_at>?) LIMIT 1").bind(leagueId,seasonId,input.tmidNumber,p.tm_account_id,now).first())fail("transaction_player_affiliated");
  player={membershipId:crypto.randomUUID(),tmidNumber:input.tmidNumber,accountId:p.tm_account_id,name:p.tm_name};
  changes.push(db.prepare("INSERT INTO season_roster_memberships(membership_id,league_id,season_id,franchise_key,tmid_number,role_key,status,joined_at,left_at,assigned_by_tmid_number,reason,created_at,updated_at) VALUES(?,?,?,?,?,'player','active',?,NULL,?,?,?,?)").bind(player.membershipId,leagueId,seasonId,franchiseKey,input.tmidNumber,now,actorTmidNumber,input.reason.trim(),now,now));
 }else player={tmidNumber:input.tmidNumber};
 const projected=projectPlayerTransaction(c.roster.roster,{...input,franchiseKey,player});
 player=projected.player;
 if(input.action==="sign"){
  const cap=await capFor(db,{...scope,division:input.division},projected.group,now,c.policy.policy);
  if(cap.status!=="within_cap")fail(cap.status==="over_cap"?"salary_cap_exceeded":"salary_cap_snapshot_required");
 }else{
  const membership=await db.prepare("SELECT 1 AS ok FROM season_roster_memberships WHERE league_id=? AND season_id=? AND membership_id=? AND franchise_key=? AND tmid_number=? AND role_key='player' AND status='active'").bind(leagueId,seasonId,player.membershipId,franchiseKey,player.tmidNumber).first();
  if(!membership)fail("transaction_context_changed");
  changes.push(db.prepare("UPDATE season_roster_memberships SET status='ended',left_at=?,updated_at=? WHERE league_id=? AND season_id=? AND membership_id=? AND status='active'").bind(now,now,leagueId,seasonId,player.membershipId));
 }
 const audit=db.prepare("INSERT INTO season_player_transactions(transaction_id,league_id,season_id,division,franchise_key,action,membership_id,tmid_number,slot_key,window_revision,policy_revision,previous_roster_revision,new_roster_revision,expected_generation,actor_tmid_number,effective_at,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(input.requestId,leagueId,seasonId,input.division,franchiseKey,input.action,player.membershipId,player.tmidNumber,input.slotKey,c.window.revision,c.policy.revision,c.roster.revision,c.roster.revision+1,c.gen,actorTmidNumber,now,input.reason.trim());
 const write=db.prepare("INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(leagueId,seasonId,c.roster.revision+1,now,c.policy.revision,JSON.stringify(projected.next),actorTmidNumber,input.reason.trim(),now);
 try{await db.batch([audit,...changes,write]);}catch(e){const concurrent=await lookup();if(concurrent)return receipt(concurrent);throw e;}
 return receipt(await lookup());
}
