import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from './season-competition-policy.js';
import {readEligibilityHistory,calculateEligibility,easternDate} from './competition-eligibility.js';
import {readModerationRestrictions} from './competition-suspensions.js';
const fail=code=>{throw Error(code)};
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const gen=async(db,l)=>Number((await db.prepare('SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n').bind(l).first())?.n??0);
const clock=()=>Math.floor(Date.now()/1000);
// The move never edits franchise membership or substitute/displaced designations.
export function projectRosterActivity(roster,{division,franchiseKey,tmidNumber,action}){
 if(!['activate','deactivate'].includes(action)||!pos(tmidNumber))fail('invalid_roster_activity');
 const next=structuredClone(roster),g=next.groups.find(x=>x.division===division&&x.franchiseKey===franchiseKey);
 if(!g||!Array.isArray(g.slots)||!Array.isArray(g.players))fail('roster_activity_roster_unconfirmed');
 const from=action==='deactivate'?'players':'inactivePlayers',to=action==='deactivate'?'inactivePlayers':'players';
 const player=g[from]?.find(x=>x.tmidNumber===tmidNumber);
 if(!player||!key(player.membershipId)||!key(player.slotKey)||!key(player.accountId))fail('roster_activity_player_unconfirmed');
 const slot=g.slots.find(x=>x.slotKey===player.slotKey);
 if(!slot||slot.membershipId!==(action==='deactivate'?player.membershipId:null))fail('roster_activity_slot_unavailable');
 if(next.groups.flatMap(x=>[...x.players,...(x.substitutePlayers??[]),...(x.displacedPlayers??[]),...(x.inactivePlayers??[])]).filter(x=>x.tmidNumber===tmidNumber||x.membershipId===player.membershipId||x.accountId===player.accountId).length!==1)fail('roster_activity_duplicate_designation');
 g[from]=g[from].filter(x=>x.membershipId!==player.membershipId);
 g[to]=[...(g[to]??[]),player].sort((a,b)=>a.tmidNumber-b.tmidNumber);
 slot.membershipId=action==='activate'?player.membershipId:null;
 return {next,player,slotKey:slot.slotKey};
}
async function authorize(db,args,now){
 const {leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(![leagueId,seasonId,division,franchiseKey,input?.requestId].every(key)||!pos(now)||!pos(actorTmidNumber)||!pos(input.tmidNumber)||!['activate','deactivate'].includes(input.action)||!pos(input.expectedPolicyRevision)||!pos(input.expectedRosterRevision)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0||typeof input.reason!=='string'||!input.reason.trim()||input.reason.trim().length>500)fail('invalid_roster_activity');
 await requireRosterActivityAuthority(db,{leagueId,franchiseKey,actorTmidNumber},now);
}
export async function requireRosterActivityAuthority(db,{leagueId,franchiseKey,actorTmidNumber},now=clock()){
 if(![leagueId,franchiseKey].every(key)||!pos(actorTmidNumber)||!pos(now))fail('invalid_roster_activity');
 if(!await db.prepare("SELECT 1 AS ok FROM franchise_staff_assignments a JOIN player_records x ON x.league_id=a.league_id AND x.tmid_number=a.tmid_number WHERE a.league_id=? AND a.franchise_key=? AND a.tmid_number=? AND a.status='active' AND a.position IN('gm','agm') AND a.starts_at<=? AND (a.ends_at IS NULL OR a.ends_at>?) AND x.membership_status='active'").bind(leagueId,franchiseKey,actorTmidNumber,now,now).first())fail('roster_activity_authority_required');
}
async function prepare(db,args,now){
 const {leagueId,seasonId,division,franchiseKey,input}=args;
 if(await gen(db,leagueId)!==input.expectedGeneration)fail('roster_activity_context_changed');
 const [p,r,latest]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId)]);
 const rule=p?.policy.rosterManagement?.inactiveRoster;
 if(!rule||!p.policy.divisions.includes(division))fail('roster_activity_policy_unconfigured');
 if(!r||r.policyRevision!==p.revision||r.revision!==latest?.revision||r.revision!==input.expectedRosterRevision||p.revision!==input.expectedPolicyRevision||r.effectiveAt>=now)fail('roster_activity_context_changed');
 const projected=projectRosterActivity(r.roster,{division,franchiseKey,tmidNumber:input.tmidNumber,action:input.action});
 let eligibility=null;
 if(input.action==='activate'){
  if(now>=rule.activationEndsAt)fail('roster_activity_cutoff_closed');
  if(p.policy.salaryCap?.divisions?.[division]?.enforcement!=='roster_transactions')fail('roster_activity_salary_cap_unconfigured');
  if(!await db.prepare("SELECT 1 AS ok FROM season_registrations WHERE league_id=? AND season_id=? AND tmid_number=? AND status='active'").bind(leagueId,seasonId,input.tmidNumber).first())fail('roster_activity_registration_required');
  if((await readModerationRestrictions(db,{leagueId,tmidNumbers:[input.tmidNumber],activity:'official',asOf:now}))[0]?.moderationActive!==false)fail('roster_activity_eligibility_unconfirmed');
  const scope={leagueId,seasonId,division,asOf:now},history=await readEligibilityHistory(db,scope);
  // Returning to the same vacant slot preserves its historical usage/eligibility
  // lineage. Do not inherit another player's review or reset a used allowance.
  let last=null;
  for(const old of history.rosters){
   const g=old.roster.groups.find(x=>x.division===division&&x.franchiseKey===franchiseKey);
   const s=g?.slots?.find(x=>x.slotKey===projected.slotKey);
   if(s?.membershipId!=null)last=s.membershipId;
  }
  if(last!==projected.player.membershipId)fail('roster_activity_slot_history_changed');
  const result=calculateEligibility({...scope,...history,rosters:[...history.rosters,{revision:r.revision+1,effectiveAt:now,policyRevision:p.revision,roster:projected.next}]});
  const row=result.rows.find(x=>x.tmidNumber===input.tmidNumber&&x.franchiseKey===franchiseKey&&x.slotKey===projected.slotKey);
  if(!result.coverageComplete||row?.eligible!==true||row.reviewedTmidNumber!==input.tmidNumber||row.inherited!==false||!pos(row.reviewEffectiveAt))fail('roster_activity_eligibility_unconfirmed');
  eligibility={reviewedAt:row.reviewEffectiveAt,date:easternDate(now)};
 }
 if(await gen(db,leagueId)!==input.expectedGeneration)fail('roster_activity_context_changed');
 return {p,r,projected,eligibility};
}
// Called with an authenticated actor by the gated Activity route.
// The audit insert and the derived roster write share one SQLite statement.
export async function recordRosterActivity(db,args,{now=clock()}={}){
 const {leagueId,seasonId,division,franchiseKey,actorTmidNumber,input}=args;
 if(input?.confirm!==true)fail('roster_activity_confirmation_required');
 await authorize(db,args,now);
 const lookup=()=>db.prepare('SELECT * FROM competition_roster_activity_transactions WHERE transaction_id=?').bind(input.requestId).first();
 const receipt=r=>{
  if(r.league_id!==leagueId||r.season_id!==seasonId||r.division!==division||r.franchise_key!==franchiseKey||r.actor_tmid_number!==actorTmidNumber||r.action!==input.action||r.tmid_number!==input.tmidNumber||r.policy_revision!==input.expectedPolicyRevision||r.previous_roster_revision!==input.expectedRosterRevision||r.expected_generation!==input.expectedGeneration||r.reason!==input.reason.trim())fail('roster_activity_request_conflict');
  return {transactionId:r.transaction_id,action:r.action,tmidNumber:r.tmid_number,slotKey:r.slot_key,rosterRevision:r.new_roster_revision,effectiveAt:r.effective_at};
 };
 const prior=await lookup();if(prior)return receipt(prior);
 const c=await prepare(db,args,now);
 try{await db.prepare('INSERT INTO competition_roster_activity_transactions(transaction_id,league_id,season_id,division,franchise_key,action,membership_id,tmid_number,slot_key,policy_revision,previous_roster_revision,new_roster_revision,expected_generation,effective_at,actor_tmid_number,eligibility_review_at,eligibility_date,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(input.requestId,leagueId,seasonId,division,franchiseKey,input.action,c.projected.player.membershipId,input.tmidNumber,c.projected.slotKey,c.p.revision,c.r.revision,c.r.revision+1,input.expectedGeneration,now,actorTmidNumber,c.eligibility?.reviewedAt??null,c.eligibility?.date??null,input.reason.trim()).run();}catch(e){const concurrent=await lookup();if(concurrent)return receipt(concurrent);throw e;}
 return receipt(await lookup());
}
