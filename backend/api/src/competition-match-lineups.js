import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {readEligibility} from "./competition-eligibility.js";
import {readModerationRestrictions} from "./competition-suspensions.js";
import {readUsageLedger} from "./competition-usage.js";
import {substituteTermAllowsMatch} from "./substitute-transactions.js";
const fail=code=>{throw Error(code)};
const pos=v=>Number.isSafeInteger(v)&&v>0;
const text=v=>typeof v==="string"&&v.trim().length>0;
const key=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(v);
const exact=(v,fields)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).every(k=>fields.includes(k));
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const matchScope=m=>({matchId:m.match_id,roundKey:m.round_key,scheduleVersion:m.schedule_version,scheduledStartAt:m.scheduled_start_at});
const groupFor=(r,m,t)=>r.roster.groups.find(g=>g.division===m.division&&g.franchiseKey===t);
// Map indices identify occurrences, not map UIDs. Plans cover every configured map.
export function normalizeMatchLineup({match,policy,roster,maps,eligibilityRows,moderationRows,usage,reviewedSubstitutes=[]}){
 const p=policy?.policy,rule=p?.rosterManagement?.matchCoverage,count=p?.scoring?.mapCount;
 if(!rule||p.format!=="2v2"||!pos(count)||count>100||roster?.policyRevision!==policy.revision||!pos(match.scheduled_start_at)||!p.divisions.includes(match.division)||!Array.isArray(maps)||maps.length!==count)fail("lineup_policy_unconfirmed");
 if(!Array.isArray(reviewedSubstitutes)||reviewedSubstitutes.some(n=>!pos(n))||new Set(reviewedSubstitutes).size!==reviewedSubstitutes.length)fail("invalid_lineup_substitute_review");
 const teams=[match.home_team_key,match.away_team_key];
 if(!teams.every(key)||teams[0]===teams[1])fail("lineup_scope_invalid");
 const groups=new Map(teams.map(t=>[t,groupFor(roster,match,t)]));
 for(const g of groups.values())if(!g||!Array.isArray(g.slots)||g.slots.length!==p.rosterSize||new Set(g.slots.map(s=>s.slotKey)).size!==p.rosterSize||!Array.isArray(g.players))fail("lineup_roster_unconfirmed");
 const moderation=id=>moderationRows.find(x=>x.tmidNumber===id)?.moderationActive;
 const eligibility=(t,player)=>eligibilityRows.find(x=>x.tmidNumber===player.tmidNumber&&x.franchiseKey===t&&x.slotKey===player.slotKey)?.eligible;
 const usedSubs=new Set(),playerSlots=new Map(),normalized=[];
 for(let i=0;i<count;i++){
  const map=maps[i];
  if(!exact(map,["mapIndex","players"])||map.mapIndex!==i||!Array.isArray(map.players)||map.players.length!==4)fail("invalid_lineup_map");
  const slots=new Set(),ids=new Set(),rows=[];
  for(const x of map.players){
   if(!exact(x,["franchiseKey","activeSlotKey","tmidNumber"])||!groups.has(x.franchiseKey)||!key(x.activeSlotKey)||!pos(x.tmidNumber)||ids.has(x.tmidNumber))fail("invalid_lineup_player");
   const k=JSON.stringify([x.franchiseKey,x.activeSlotKey]);
   if(slots.has(k))fail("duplicate_lineup_active_slot");
   slots.add(k);ids.add(x.tmidNumber);
   if(playerSlots.has(x.tmidNumber)&&playerSlots.get(x.tmidNumber)!==k)fail("lineup_player_slot_changed");
   playerSlots.set(x.tmidNumber,k);
   const g=groups.get(x.franchiseKey),slot=g.slots.find(s=>s.slotKey===x.activeSlotKey);
   if(!slot)fail("lineup_active_slot_unknown");
   const occupant=g.players.find(y=>y.membershipId===slot.membershipId&&y.slotKey===slot.slotKey);
   if(slot.membershipId!==null&&!occupant)fail("lineup_active_slot_unknown");
   const active=occupant?.tmidNumber===x.tmidNumber?occupant:null;
   const sub=active?null:(g.substitutePlayers??[]).find(y=>y.tmidNumber===x.tmidNumber);
   if(!active&&!sub)fail("lineup_player_not_assigned");
   const player=active??sub;
   if(moderation(player.tmidNumber)!==false)fail("lineup_moderation_unconfirmed");
   if(active&&eligibility(x.franchiseKey,active)!==true)fail("lineup_active_eligibility_unconfirmed");
   if(sub){
    if(!g.substituteSlots?.some(s=>s.slotKey===sub.slotKey&&s.membershipId===sub.membershipId)||!substituteTermAllowsMatch(sub.signing,matchScope(match)))fail("lineup_substitute_term_invalid");
    if(!reviewedSubstitutes.includes(sub.tmidNumber))fail("lineup_substitute_eligibility_review_required");
    // Emergency-only initial implementation: known suspended occupant or vacant
    // slot. Ordinary absence will need a separate reviewed availability contract.
    if(!rule.allowFullRoster&&occupant&&moderation(occupant.tmidNumber)!==true&&eligibility(x.franchiseKey,occupant)!==false)fail("lineup_full_roster_substitution_disabled");
    usedSubs.add(sub.tmidNumber);
   }
   if(p.verification?.enforceUsage===true){
    const allowance=usage?.slots.find(y=>y.franchiseKey===x.franchiseKey&&y.slotKey===x.activeSlotKey);
    if(!usage?.complete||!Number.isSafeInteger(allowance?.remaining)||allowance.remaining<=0)fail("lineup_slot_usage_unconfirmed");
   }else if(p.verification?.enforceUsage!==false)fail("lineup_usage_policy_unconfirmed");
   if(!text(player.accountId)||!text(player.membershipId))fail("lineup_identity_unconfirmed");
   rows.push({franchiseKey:x.franchiseKey,activeSlotKey:x.activeSlotKey,tmidNumber:x.tmidNumber,accountId:player.accountId,membershipId:player.membershipId,designation:active?"active":"substitute",rosterSlotKey:player.slotKey,signingTransactionId:sub?.signing?.transactionId??null});
  }
  if(teams.some(t=>rows.filter(x=>x.franchiseKey===t).length!==2))fail("lineup_team_size_invalid");
  if(new Set(rows.map(x=>x.accountId)).size!==4)fail("lineup_identity_unconfirmed");
  rows.sort((a,b)=>a.franchiseKey.localeCompare(b.franchiseKey)||a.activeSlotKey.localeCompare(b.activeSlotKey));
  if(rule.granularity==="match"&&i>0&&JSON.stringify(rows)!==JSON.stringify(normalized[0].players))fail("lineup_map_changes_disabled");
  normalized.push({mapIndex:i,players:rows});
 }
 if(reviewedSubstitutes.some(id=>!usedSubs.has(id)))fail("lineup_unused_substitute_review");
 return {schema:"zenith.match-lineup.v1",...matchScope(match),seasonId:match.season_id,division:match.division,policyRevision:policy.revision,rosterRevision:roster.revision,granularity:rule.granularity,maps:normalized,reviewedSubstitutes:[...usedSubs].sort((a,b)=>a-b)};
}
export async function recordReviewedMatchLineup(db,{leagueId,matchId,actorTmidNumber,input},{now=Math.floor(Date.now()/1000)}={}){
 if(!key(leagueId)||!key(matchId)||!pos(actorTmidNumber)||input?.confirm!==true||input.attestSubstituteEligibility!==true||!text(input.reason)||input.reason.trim().length>500||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_lineup_review");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(await gen(db,leagueId)!==input.expectedGeneration)fail("lineup_context_changed");
 const match=await db.prepare("SELECT * FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match||match.status!=="scheduled"||match.scheduled_start_at<=now||match.schedule_version!==input.expectedScheduleVersion)fail("lineup_context_changed");
 const asOf=match.scheduled_start_at,args={leagueId,seasonId:match.season_id,division:match.division,asOf};
 const [policy,roster,eligibility]=await Promise.all([getSeasonCompetitionPolicy(db,leagueId,match.season_id,asOf),getSeasonDivisionRoster(db,leagueId,match.season_id,asOf),readEligibility(db,args)]);
 if(!policy||!roster||policy.revision!==input.expectedPolicyRevision||roster.revision!==input.expectedRosterRevision)fail("lineup_context_changed");
 const ids=[...new Set([match.home_team_key,match.away_team_key].flatMap(t=>{const g=groupFor(roster,match,t);return [...(g?.players??[]),...(g?.substitutePlayers??[])].map(p=>p.tmidNumber)}))];
 const moderationRows=await readModerationRestrictions(db,{leagueId,tmidNumbers:ids,asOf});
 const usage=policy.policy.verification?.enforceUsage===true?await readUsageLedger(db,{...args,stage:match.stage,beforeEventsAt:asOf}):null;
 if(usage&&await db.prepare("SELECT 1 AS pending FROM matches m WHERE m.league_id=? AND m.season_id=? AND m.division=? AND m.stage=? AND m.match_id<>? AND m.status<>'cancelled' AND (m.scheduled_start_at IS NULL OR m.scheduled_start_at<=?) AND (m.home_team_key IN (?,?) OR m.away_team_key IN (?,?)) AND NOT EXISTS(SELECT 1 FROM league_competition_events e WHERE e.league_id=m.league_id AND e.match_id=m.match_id AND e.scheduled_start_at<?) LIMIT 1").bind(leagueId,match.season_id,match.division,match.stage,matchId,asOf,match.home_team_key,match.away_team_key,match.home_team_key,match.away_team_key,asOf).first())fail("lineup_prior_usage_unresolved");
 const lineup=normalizeMatchLineup({match,policy,roster,maps:input.maps,reviewedSubstitutes:input.reviewedSubstitutes,eligibilityRows:eligibility.rows,moderationRows,usage});
 // Confirm actual membership intervals and identity for each selected racer.
 const chosen=new Map(lineup.maps.flatMap(m=>m.players).map(x=>[x.tmidNumber,x]));
 for(const x of chosen.values()){
  const row=await db.prepare("SELECT m.franchise_key,m.tmid_number,p.tm_account_id,p.membership_status FROM season_roster_memberships m JOIN player_records p ON p.league_id=m.league_id AND p.tmid_number=m.tmid_number WHERE m.league_id=? AND m.season_id=? AND m.membership_id=? AND m.joined_at<=? AND (m.left_at IS NULL OR m.left_at>?)").bind(leagueId,match.season_id,x.membershipId,asOf,asOf).first();
  if(!row||row.franchise_key!==x.franchiseKey||row.tmid_number!==x.tmidNumber||row.tm_account_id!==x.accountId||row.membership_status!=="active")fail("lineup_membership_unconfirmed");
 }
 const revision=input.expectedRevision+1;
 await db.prepare("INSERT INTO competition_match_lineups(league_id,match_id,revision,season_id,division,schedule_version,scheduled_start_at,policy_revision,roster_revision,expected_generation,lineup_json,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(leagueId,matchId,revision,match.season_id,match.division,match.schedule_version,asOf,policy.revision,roster.revision,input.expectedGeneration,JSON.stringify(lineup),actorTmidNumber,input.reason.trim(),now).run();
 return {revision,lineup};
}
export async function readLatestMatchLineup(db,leagueId,matchId){
 const row=await db.prepare("SELECT * FROM competition_match_lineups WHERE league_id=? AND match_id=? ORDER BY revision DESC LIMIT 1").bind(leagueId,matchId).first();
 if(!row)return null;
 return {revision:row.revision,lineup:JSON.parse(row.lineup_json),recordedAt:row.recorded_at};
}
// Pure accounting draft from reviewed actual participation, not a persisted
// allocation or inference from the planned lineup. All played maps must match
// their frozen plan; unknown/missing evidence cannot silently consume usage.
export function deriveCoveredSlotCharges(lineup,actualMaps){
 if(lineup?.schema!=="zenith.match-lineup.v1"||!Array.isArray(lineup.maps)||!Array.isArray(actualMaps)||actualMaps.length!==lineup.maps.length)fail("lineup_actual_maps_unconfirmed");
 const charges=new Map(),people=new Map();
 for(let i=0;i<lineup.maps.length;i++){
  const planned=lineup.maps[i],actual=actualMaps[i];
  if(actual?.mapIndex!==planned.mapIndex||!Array.isArray(actual.tmidNumbers)||actual.tmidNumbers.length!==4||new Set(actual.tmidNumbers).size!==4||planned.players.some(p=>!actual.tmidNumbers.includes(p.tmidNumber)))fail("lineup_actual_participation_mismatch");
  for(const p of planned.players){
   const k=JSON.stringify([p.franchiseKey,p.activeSlotKey]),slot=charges.get(k)??{franchiseKey:p.franchiseKey,slotKey:p.activeSlotKey};
   charges.set(k,slot);
   const person=people.get(p.tmidNumber)??{tmidNumber:p.tmidNumber,franchiseKey:p.franchiseKey,slotKey:p.activeSlotKey,mapIndices:[]};
   if(person.franchiseKey!==p.franchiseKey||person.slotKey!==p.activeSlotKey)fail("lineup_player_slot_changed");
   person.mapIndices.push(planned.mapIndex);people.set(p.tmidNumber,person);
  }
 }
 return {schema:"zenith.covered-slot-allocation.v1",kind:"played",players:[...people.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber),charges:[...charges.values()].sort((a,b)=>a.franchiseKey.localeCompare(b.franchiseKey)||a.slotKey.localeCompare(b.slotKey))};
}
