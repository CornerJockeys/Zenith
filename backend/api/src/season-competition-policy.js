import {normalizeScrimEligibilityPreview} from "./scrim-eligibility-policy.js";
import {normalizeSalaryCapPolicy} from "./salary-cap-policy.js";
import {normalizeSuspensionServicePolicy} from "./suspension-service-policy.js";
import {normalizeRosterManagement} from "./roster-management-policy.js";
import {normalizePlayoffPolicy} from "./playoff-policy.js";
import {normalizeEligibilityPolicy} from "./eligibility-policy.js";
import {normalizeUsagePolicy} from "./usage-policy.js";
import {normalizeStandingsPolicy} from "./standings-policy.js";
import {getLeagueSettings} from "./league-config.js";
// Independent immutable effective-time revisions; full rosters, not mutable player slots.
const fail=code=>{throw Error(code)};
const key=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(v)&&!["__proto__","constructor","prototype"].includes(v);
const int=(v,min,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const formatKey=v=>["2v2","3v3"].includes(String(v??"").toLowerCase());
const exact=(v,keys)=>obj(v)&&Object.keys(v).every(k=>keys.includes(k));
const nullable=(v,check)=>v===null||check(v);
const inheritance=(v,allowed)=>{if(v==null||v==="unconfigured")return null;if(!allowed.includes(v))fail("invalid_slot_inheritance");return v;};
export function normalizeSlotInheritance(value){
 if(value!=null&&!exact(value,["usage","eligibility"]))fail("invalid_slot_inheritance");
 return {usage:inheritance(value?.usage,["inherit_slot","fresh"]),eligibility:inheritance(value?.eligibility,["inherit_slot","recalculate"])};
}
export function normalizeCompetitionPolicy(input){
 if(!exact(input,["format","rosterSize","divisions","scoring","verification","standings","usage","eligibility","ncp","playoffs","slotInheritance","rosterManagement","suspensionService","salaryCap","scrimEligibilityPreview"])||input.format!=="2v2"||input.rosterSize!==3||
 !Array.isArray(input.divisions)||input.divisions.length<1||input.divisions.length>8||input.divisions.some(d=>!key(d)||formatKey(d))||new Set(input.divisions).size!==input.divisions.length)fail("invalid_competition_structure");
 // No guessed standings, usage, eligibility, NCP or playoff rules. Extend these
 // contracts with actual approved rule schemas in their owning implementation batch.
 for(const k of ["ncp"])if(input[k]!=null)fail("competition_rule_contract_not_defined");
 const scoring=input.scoring??null,verification=input.verification??null;
 if(scoring!==null&&(!exact(scoring,["mode","mapCount","cup"])||!["Cup","Teams"].includes(scoring.mode)||!int(scoring.mapCount,1,100)))fail("invalid_competition_scoring");
 let cup=null;
 if(scoring?.mode==="Cup"){
  const c=scoring.cup;
  if(!exact(c,["finalistThreshold","pointsDistribution","finishTimeout","winnersRequired"])||!int(c.finalistThreshold,1,100000)||!Array.isArray(c.pointsDistribution)||c.pointsDistribution.length!==4||c.pointsDistribution.some(x=>!int(x,0,100000))||!int(c.finishTimeout,0,10000)||!int(c.winnersRequired,1,4))fail("invalid_competition_cup");
  cup={finalistThreshold:c.finalistThreshold,pointsDistribution:c.pointsDistribution.join(","),finishTimeout:c.finishTimeout,winnersRequired:c.winnersRequired};
 }else if(scoring?.cup!=null)fail("invalid_competition_cup");
 if(verification!==null&&(!exact(verification,["enforceEligibility","enforceUsage"])||!nullable(verification.enforceEligibility,v=>typeof v==="boolean")||!nullable(verification.enforceUsage,v=>typeof v==="boolean")))fail("invalid_competition_verification");
 const suspensionService=normalizeSuspensionServicePolicy(input.suspensionService);
 const salaryCap=normalizeSalaryCapPolicy(input.salaryCap,input.divisions);
 const scrimEligibilityPreview=normalizeScrimEligibilityPreview(input.scrimEligibilityPreview,input.divisions);
 return {schema:"zenith.season-competition-policy.v1",...(suspensionService?{suspensionService}:{}),...(salaryCap?{salaryCap}:{}),...(scrimEligibilityPreview?{scrimEligibilityPreview}:{}),format:"2v2",rosterSize:3,teamSize:2,rosterManagement:normalizeRosterManagement(input.rosterManagement,input.divisions),slotInheritance:normalizeSlotInheritance(input.slotInheritance),divisions:[...input.divisions].sort(),scoring:scoring?{mode:scoring.mode,mapCount:scoring.mapCount,cup}:null,verification:verification?{enforceSkillDivisions:true,enforceEligibility:verification.enforceEligibility,enforceUsage:verification.enforceUsage}:null,standings:normalizeStandingsPolicy(input.standings),usage:normalizeUsagePolicy(input.usage,input.divisions),eligibility:normalizeEligibilityPolicy(input.eligibility),ncp:null,playoffs:normalizePlayoffPolicy(input.playoffs)};
}
const tables={policy:"season_competition_policies",roster:"season_division_rosters"};
async function readRevision(db,kind,leagueId,seasonId,effectiveAt=null){
 const table=tables[kind],filter=effectiveAt==null?"":" AND effective_at<=?";
 const row=await db.prepare("SELECT * FROM "+table+" WHERE league_id=? AND season_id=?"+filter+" ORDER BY effective_at DESC LIMIT 1").bind(leagueId,seasonId,...(effectiveAt==null?[]:[effectiveAt])).first();
 if(!row)return null;
 return {revision:Number(row.revision),effectiveAt:Number(row.effective_at),actorTmidNumber:row.execution_mode==="automatic"?null:Number(row.actor_tmid_number),...(kind==="roster"?{executionMode:row.execution_mode??"staff",sourceReviewerTmidNumber:row.execution_mode==="automatic"?Number(row.actor_tmid_number):null}:{}),recordedAt:Number(row.recorded_at),reason:row.reason,...(kind==="policy"?{policy:JSON.parse(row.policy_json)}:{policyRevision:Number(row.policy_revision),roster:JSON.parse(row.roster_json)})};
}
export async function getSeasonCompetitionPolicy(db,leagueId,seasonId,effectiveAt){return readRevision(db,"policy",leagueId,seasonId,effectiveAt);}
export async function getSeasonDivisionRoster(db,leagueId,seasonId,effectiveAt){return readRevision(db,"roster",leagueId,seasonId,effectiveAt);}
async function prepareWrite(db,{leagueId,seasonId,actorTmidNumber,input},kind,now){
 if(!db||!leagueId||!seasonId||!int(actorTmidNumber,1)||input?.confirm!==true||!int(input.expectedRevision,0)||!int(input.expectedGeneration,0)||!int(input.effectiveAt,1)||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500)fail("invalid_competition_revision");
 if(input.effectiveAt<now&&input.attestHistorical!==true)fail("competition_historical_attestation_required");
 if(!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const state=await db.prepare("SELECT s.status,COALESCE(g.generation,0) AS generation FROM seasons s LEFT JOIN verification_config_generations g ON g.league_id=s.league_id WHERE s.league_id=? AND s.season_id=?").bind(leagueId,seasonId).first();
 if(!state||!["planned","registration","active"].includes(state.status))fail("season_not_editable");
 const latest=await readRevision(db,kind,leagueId,seasonId);
 if(input.expectedGeneration!==Number(state.generation)||input.expectedRevision!==(latest?.revision??0)||input.effectiveAt<=(latest?.effectiveAt??0))fail("competition_revision_conflict");
 // Subsequent historical revisions belong to P0-8, not routine roster/policy edits.
 if(latest&&input.effectiveAt<now)fail("competition_history_requires_correction");
 return {revision:input.expectedRevision+1,reason:input.reason.trim()};
}
const guard="EXISTS(SELECT 1 FROM seasons s WHERE s.league_id=? AND s.season_id=? AND s.status IN('planned','registration','active')) AND EXISTS(SELECT 1 FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active') AND COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0)=?";
const guardArgs=(leagueId,seasonId,actor,input)=>[leagueId,seasonId,leagueId,actor,leagueId,input.expectedGeneration];
export async function recordSeasonCompetitionPolicy(db,args,{now=Math.floor(Date.now()/1000)}={}){
 const {leagueId,seasonId,actorTmidNumber,input}=args;
 const state=await prepareWrite(db,args,"policy",now);
 const settings=await getLeagueSettings(db,leagueId);
 const policy=normalizeCompetitionPolicy({...input.policy,slotInheritance:Object.hasOwn(input.policy??{},"slotInheritance")?input.policy.slotInheritance:{usage:settings["competition.slot_usage_inheritance"],eligibility:settings["competition.slot_eligibility_inheritance"]}});
 const write=await db.prepare("INSERT INTO season_competition_policies(league_id,season_id,revision,effective_at,policy_json,actor_tmid_number,reason,recorded_at) SELECT ?,?,?,?,?,?,?,? WHERE "+guard).bind(leagueId,seasonId,state.revision,input.effectiveAt,JSON.stringify(policy),actorTmidNumber,state.reason,now,...guardArgs(leagueId,seasonId,actorTmidNumber,input)).run();
 if(Number(write.meta?.changes??0)!==1)fail("competition_revision_conflict");
 return {revision:state.revision,effectiveAt:input.effectiveAt,policy};
}
export function normalizeDivisionRoster(input,policy,identityRows,activeTeams){
 if(!Array.isArray(input)||input.length<1||input.length>192)fail("invalid_division_roster");
 const rows=new Map(identityRows.map(p=>[p.membership_id,p])),teams=new Set(activeTeams),scopes=new Set(),players=new Set(),accounts=new Set(),groups=[];
 for(const g of input){
  if(!exact(g,["division","franchiseKey","membershipIds","slots","substituteSlots"])||!policy.divisions.includes(g.division)||!teams.has(g.franchiseKey)||Object.hasOwn(g,"membershipIds")===Object.hasOwn(g,"slots"))fail("invalid_division_roster_group");
  let slots=null,ids=g.membershipIds;
  if(Object.hasOwn(g,"slots")){
   if(!Array.isArray(g.slots)||g.slots.length>policy.rosterSize)fail("invalid_division_roster_group");
   const slotKeys=new Set();
   slots=g.slots.map(s=>{
    if(!exact(s,["slotKey","membershipId"])||!key(s.slotKey)||slotKeys.has(s.slotKey)||!(s.membershipId===null||typeof s.membershipId==="string"&&s.membershipId.length>0))fail("invalid_roster_slot");
    slotKeys.add(s.slotKey);return {slotKey:s.slotKey,membershipId:s.membershipId};
   }).sort((a,b)=>a.slotKey.localeCompare(b.slotKey));
   ids=slots.filter(s=>s.membershipId!==null).map(s=>s.membershipId);
  }
  if(!Array.isArray(ids)||ids.length>policy.rosterSize)fail("invalid_division_roster_group");
  const scope=JSON.stringify([g.division,g.franchiseKey]);
  if(scopes.has(scope))fail("duplicate_division_roster_group");scopes.add(scope);
  let substituteSlots=null,substituteIds=[];
  if(Object.hasOwn(g,"substituteSlots")){
   const cap=policy.rosterManagement?.substituteCapacity?.[g.division];
   if(!Number.isSafeInteger(cap)||!Array.isArray(g.substituteSlots)||g.substituteSlots.length>cap||!Array.isArray(slots))fail("substitute_capacity_unconfirmed");
   const keys=new Set(slots.map(s=>s.slotKey));
   substituteSlots=g.substituteSlots.map(x=>{
    if(!exact(x,["slotKey","membershipId"])||!key(x.slotKey)||keys.has(x.slotKey)||!(x.membershipId===null||typeof x.membershipId==="string"&&x.membershipId.length>0))fail("invalid_substitute_slot");
    keys.add(x.slotKey);return {slotKey:x.slotKey,membershipId:x.membershipId};
   }).sort((a,b)=>a.slotKey.localeCompare(b.slotKey));
   substituteIds=substituteSlots.filter(x=>x.membershipId!==null).map(x=>x.membershipId);
  }
  const members=[],substitutePlayers=[];
  for(const id of [...ids,...substituteIds]){
   const p=rows.get(id);
   if(!p||p.franchise_key!==g.franchiseKey||p.role_key!=="player"||!int(p.tmid_number,1)||typeof p.tm_account_id!=="string"||!p.tm_account_id.trim()||typeof p.tm_name!=="string"||!p.tm_name.trim())fail("division_roster_membership_mismatch");
   // A franchise member has a single competitive division in this revision.
   if(players.has(p.tmid_number)||accounts.has(p.tm_account_id))fail("duplicate_division_roster_player");
   players.add(p.tmid_number);accounts.add(p.tm_account_id);
   const sub=substituteIds.includes(id)&&!ids.includes(id);
   (sub?substitutePlayers:members).push({membershipId:id,tmidNumber:p.tmid_number,accountId:p.tm_account_id,name:p.tm_name,slotKey:(sub?substituteSlots:slots)?.find(s=>s.membershipId===id)?.slotKey??null});
  }
  groups.push({division:g.division,franchiseKey:g.franchiseKey,slots,players:members.sort((a,b)=>a.tmidNumber-b.tmidNumber),...(substituteSlots===null?{}:{substituteSlots,substitutePlayers:substitutePlayers.sort((a,b)=>a.tmidNumber-b.tmidNumber)})});
 }
 return {schema:"zenith.season-division-roster.v1",groups:groups.sort((a,b)=>a.division.localeCompare(b.division)||a.franchiseKey.localeCompare(b.franchiseKey))};
}
export async function recordSeasonDivisionRoster(db,args,{now=Math.floor(Date.now()/1000)}={}){
 const {leagueId,seasonId,actorTmidNumber,input}=args;
 const state=await prepareWrite(db,args,"roster",now),p=await getSeasonCompetitionPolicy(db,leagueId,seasonId,input.effectiveAt);
 if(!p||input.expectedPolicyRevision!==p.revision)fail("competition_policy_changed");
 const identities=(await db.prepare("SELECT rm.membership_id,rm.tmid_number,rm.franchise_key,rm.role_key,pr.tm_account_id,pr.tm_name FROM season_roster_memberships rm JOIN player_records pr ON pr.league_id=rm.league_id AND pr.tmid_number=rm.tmid_number WHERE rm.league_id=? AND rm.season_id=? AND rm.joined_at<=? AND (rm.left_at IS NULL OR rm.left_at>?)").bind(leagueId,seasonId,input.effectiveAt,input.effectiveAt).all()).results??[];
 const teams=(await db.prepare("SELECT franchise_key FROM franchises WHERE league_id=? AND status='active'").bind(leagueId).all()).results??[];
 const roster=normalizeDivisionRoster(input.groups,p.policy,identities,teams.map(t=>t.franchise_key));
 // Until S3/S5, ordinary full-roster writes cannot silently drop or swap
 // occupied active/substitute designations in a managed roster.
 const previous=await getSeasonDivisionRoster(db,leagueId,seasonId,input.effectiveAt);
 if(p.policy.rosterManagement?.transactions&&roster.groups.some(g=>(g.substitutePlayers??[]).some(x=>!previous?.roster.groups.find(h=>h.division===g.division&&h.franchiseKey===g.franchiseKey)?.substitutePlayers?.some(y=>y.membershipId===x.membershipId&&y.slotKey===x.slotKey))))fail("managed_roster_transaction_required");
 if(previous&&(p.policy.rosterManagement||previous.roster.groups.some(g=>Array.isArray(g.substituteSlots)))){
  for(const group of previous.roster.groups){
   const next=roster.groups.find(g=>g.division===group.division&&g.franchiseKey===group.franchiseKey);
   for(const [slotField,playerField] of [["slots","players"],["substituteSlots","substitutePlayers"]]){
    for(const slot of group[slotField]??[]){
     const replacement=next?.[slotField]?.find(x=>x.slotKey===slot.slotKey);
     if(!replacement||replacement.membershipId!==slot.membershipId)fail("managed_roster_transaction_required");
    }
    if((group[playerField]??[]).some(x=>!next?.[playerField]?.some(y=>y.membershipId===x.membershipId&&y.tmidNumber===x.tmidNumber&&y.accountId===x.accountId)))fail("managed_roster_transaction_required");
    if(playerField==="substitutePlayers")for(const y of next?.substitutePlayers??[]){const old=group.substitutePlayers?.find(x=>x.membershipId===y.membershipId&&x.slotKey===y.slotKey);if(!old&&p.policy.rosterManagement?.transactions)fail("managed_roster_transaction_required");if(old?.signing)y.signing=old.signing;}
   }
  }
 }
 // Retain voluntary inactive designations across unrelated revisions. These
 // cannot be reclassified by the ordinary full-roster writer.
 for(const group of previous?.roster.groups??[]){
  if(!group.inactivePlayers?.length)continue;
  const next=roster.groups.find(g=>g.division===group.division&&g.franchiseKey===group.franchiseKey);
  if(!next||!p.policy.rosterManagement?.inactiveRoster)fail('managed_roster_transaction_required');
  for(const x of group.inactivePlayers)if(roster.groups.some(g=>[...g.players,...(g.substitutePlayers??[])].some(y=>y.tmidNumber===x.tmidNumber||y.accountId===x.accountId||y.membershipId===x.membershipId)))fail('managed_roster_transaction_required');
  next.inactivePlayers=structuredClone(group.inactivePlayers);
 }
 // Retain displaced affiliation history on ordinary carry-forward.
 for(const group of previous?.roster.groups??[]){
  if(!group.displacedPlayers?.length)continue;
  const next=roster.groups.find(g=>g.division===group.division&&g.franchiseKey===group.franchiseKey);
  if(!next||!p.policy.rosterManagement)fail("managed_roster_transaction_required");
  for(const x of group.displacedPlayers)if(roster.groups.some(g=>[...g.players,...(g.substitutePlayers??[])].some(y=>y.tmidNumber===x.tmidNumber||y.accountId===x.accountId||y.membershipId===x.membershipId)))fail("managed_roster_transaction_required");
  next.displacedPlayers=structuredClone(group.displacedPlayers);
 }
 const write=await db.prepare("INSERT INTO season_division_rosters(league_id,season_id,revision,effective_at,policy_revision,roster_json,actor_tmid_number,reason,recorded_at) SELECT ?,?,?,?,?,?,?,?,? WHERE "+guard).bind(leagueId,seasonId,state.revision,input.effectiveAt,p.revision,JSON.stringify(roster),actorTmidNumber,state.reason,now,...guardArgs(leagueId,seasonId,actorTmidNumber,input)).run();
 if(Number(write.meta?.changes??0)!==1)fail("competition_revision_conflict");
 return {revision:state.revision,effectiveAt:input.effectiveAt,policyRevision:p.revision,roster};
}
export async function resolveSeasonCompetitionContext(db,leagueId,match){
 const time=match.scheduled_start_at,division=match.division;
 const legacy=formatKey(division)||division==null;
 if(!int(time,1))return {scoped:!legacy,policy:null,roster:null,players:[],issues:legacy?[]:["competition_effective_time_unknown"]};
 const policy=await getSeasonCompetitionPolicy(db,leagueId,match.season_id,time);
 const roster=await getSeasonDivisionRoster(db,leagueId,match.season_id,time);
 if(legacy&&!policy&&!roster)return {scoped:false,policy:null,roster:null,players:[],issues:[]};
 const issues=[],players=[];
 if(!policy)issues.push("season_competition_policy_missing");
 if(!policy?.policy.divisions.includes(division))issues.push("skill_division_unconfigured");
 if(!roster)issues.push("season_division_roster_missing");
 // Fail closed until match-specific substitute coverage and suspension enforcement.
 if(policy?.policy.rosterManagement||roster?.roster.groups.some(g=>Array.isArray(g.substituteSlots)))issues.push("managed_roster_match_integration_pending");
 // A policy revision that changes divisions invalidates the old roster contract;
 // even a scoring-only change requires explicitly carrying the roster forward.
 if(roster&&policy&&roster.policyRevision!==policy.revision)issues.push("division_roster_policy_stale");
 for(const team of [match.home_team_key,match.away_team_key]){
  const group=roster?.roster.groups.find(g=>g.division===division&&g.franchiseKey===team);
  if(!group){issues.push("division_roster_scope_missing");continue;}
  if(group.players.length!==policy?.policy.rosterSize)issues.push("division_roster_size_unconfirmed");
  for(const p of group.players)players.push({tmid_number:p.tmidNumber,franchise_key:team,tm_name:p.name,tm_account_id:p.accountId,role_key:"player",status:"historical",membership_status:"unknown",division,membership_id:p.membershipId,slot_key:p.slotKey??null});
 }
 return {scoped:true,policy,roster,players,issues:[...new Set(issues)]};
}
export const competitionContextReference=c=>c.scoped?{policyRevision:c.policy?.revision??null,rosterRevision:c.roster?.revision??null}:null;
