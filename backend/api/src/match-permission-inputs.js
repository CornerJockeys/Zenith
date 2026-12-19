import {resolveSeasonCompetitionContext,competitionContextReference} from "./season-competition-policy.js";
// One match-effective input contract for the verifier and future league data engine.
// The staff-reviewed source is a human attestation, never an automated calculation.
const fail=code=>{throw Error(code)};
const text=(v,max)=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=max?v.trim():null;
const bool=v=>typeof v==="boolean"||v===null;
const int=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>int(v)&&v>0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const formatOf=v=>["2v2","3v3"].includes(String(v??"").toLowerCase())?String(v).toLowerCase():null;
const scopeOf=m=>({seasonId:m.season_id,stage:m.stage,roundKey:m.round_key,fixtureDivision:m.division??null,
 homeTeamKey:m.home_team_key,awayTeamKey:m.away_team_key,scheduleVersion:Number(m.schedule_version),
 effectiveAt:m.scheduled_start_at==null?null:Number(m.scheduled_start_at)});
export async function getLatestMatchPermissionInputs(db,leagueId,matchId){
 const row=await db.prepare("SELECT * FROM match_permission_inputs WHERE league_id=? AND match_id=? ORDER BY revision DESC LIMIT 1").bind(leagueId,matchId).first();
 if(!row)return null;
 return {revision:Number(row.revision),scheduleVersion:Number(row.schedule_version),effectiveAt:Number(row.effective_at),
  source:row.source,sourceReference:row.source_reference,policyVersion:row.policy_version,actorTmidNumber:Number(row.actor_tmid_number),
  recordedAt:Number(row.recorded_at),reason:row.reason,...JSON.parse(row.inputs_json)};
}
export async function getMatchPermissionRoster(db,leagueId,match,context=null){
 const competition=context??await resolveSeasonCompetitionContext(db,leagueId,match);
 if(competition.scoped){
  if(!competition.issues.includes("managed_roster_match_integration_pending"))return competition.players;
  // Include historical substitute designations for negative staff inputs.
  // This is identity coverage, not permission to play or an eligibility review.
  const reserves=(competition.roster?.roster.groups??[]).filter(g=>g.division===match.division&&[match.home_team_key,match.away_team_key].includes(g.franchiseKey)).flatMap(g=>(g.substitutePlayers??[]).filter(p=>p.signing?.startsAt<=match.scheduled_start_at&&p.signing?.expiresAt>match.scheduled_start_at).map(p=>({tmid_number:p.tmidNumber,franchise_key:g.franchiseKey,tm_name:p.name,tm_account_id:p.accountId,division:g.division,slot_key:p.slotKey,status:"historical",membership_status:"reviewed"})));
  return [...competition.players,...reserves];
 }
 const asOf=match.scheduled_start_at??null;
 const rows=await db.prepare("SELECT rm.tmid_number,rm.franchise_key,rm.role_key,rm.status,rm.joined_at,rm.left_at,pr.tm_name,pr.tm_account_id,pr.membership_status FROM season_roster_memberships rm JOIN player_records pr ON pr.league_id=rm.league_id AND pr.tmid_number=rm.tmid_number WHERE rm.league_id=? AND rm.season_id=? AND rm.franchise_key IN (?,?) AND (? IS NULL OR (rm.joined_at<=? AND (rm.left_at IS NULL OR rm.left_at>?))) AND (? IS NOT NULL OR rm.status='active') ORDER BY rm.franchise_key,rm.tmid_number").bind(leagueId,match.season_id,match.home_team_key,match.away_team_key,asOf,asOf,asOf,asOf).all();
 return rows.results??[];
}
const rosterIdentity=p=>({tmidNumber:Number(p.tmid_number),franchiseKey:p.franchise_key,accountId:p.tm_account_id});
const sorted=rows=>rows.slice().sort((a,b)=>a.tmidNumber-b.tmidNumber);
function normalizeRoster(rows){
 const ids=sorted(rows.map(rosterIdentity));
 if(!ids.length||new Set(ids.map(p=>p.tmidNumber)).size!==ids.length||
 new Set(ids.map(p=>p.accountId)).size!==ids.length||ids.some(p=>!positive(p.tmidNumber)||!text(p.accountId,200)||!text(p.franchiseKey,200)))
  fail("ambiguous_permission_roster");
 return ids;
}
function normalizeInputs(input,match,roster){
 const format=text(input.format,10),skillDivision=input.skillDivision===null?null:text(input.skillDivision,80);
 if(!formatOf(format)||format!==formatOf(format)||input.skillDivision!==null&&!skillDivision||formatOf(skillDivision))fail("invalid_permission_format");
 const fixtureFormat=formatOf(match.division);
 if(fixtureFormat&&fixtureFormat!==format||!fixtureFormat&&match.division!=null&&match.division!==skillDivision)fail("permission_fixture_scope_mismatch");
 if(!Array.isArray(input.players)||input.players.length!==roster.length||input.players.length>200)fail("permission_roster_coverage_required");
 const ids=new Set(),players=[];
 for(const p of input.players){
  if(!p||!positive(p.tmidNumber)||ids.has(p.tmidNumber)||!bool(p.eligible)||!bool(p.usageAllowed)||
   !(p.division===null||text(p.division,80)&&!formatOf(p.division)))fail("invalid_player_permission");
  const expected=roster.find(r=>r.tmidNumber===p.tmidNumber);
  if(!expected||p.franchiseKey!==expected.franchiseKey||p.accountId!==expected.accountId)fail("permission_roster_identity_mismatch");
  ids.add(p.tmidNumber);
  players.push({...expected,eligible:p.eligible,usageAllowed:p.usageAllowed,division:p.division===null?null:p.division.trim()});
 }
 return {scope:scopeOf(match),format,skillDivision,players:sorted(players)};
}
export async function recordReviewedMatchPermissionInputs(db,{leagueId,matchId,actorTmidNumber,input}){
 if(!db||!leagueId||!matchId||!positive(actorTmidNumber))fail("invalid_permission_request");
 if(input?.confirm!==true||input.attestHistorical!==true||!int(input.expectedRevision)||!int(input.expectedInputRevision)||
 !int(input.expectedSourceGeneration)||!text(input.reason,500)||!text(input.sourceReference,500)||!text(input.policyVersion,120))
  fail("invalid_permission_confirmation");
 if(!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const match=await db.prepare("SELECT m.*,COALESCE((SELECT generation FROM verification_config_generations g WHERE g.league_id=m.league_id),0) AS source_generation,EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id) AS published,EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id) AS outcome FROM matches m WHERE m.league_id=? AND m.match_id=?").bind(leagueId,matchId).first();
 const now=Math.floor(Date.now()/1000);
 if(!match||!["scheduled","played"].includes(match.status)||match.published||match.outcome||!positive(match.scheduled_start_at)||match.scheduled_start_at>now)fail("historical_permission_match_not_reviewable");
 if(input.effectiveAt!==match.scheduled_start_at||input.scheduleVersion!==Number(match.schedule_version))fail("permission_effective_scope_mismatch");
 if(input.expectedInputRevision!==Number(match.verification_input_revision)||input.expectedSourceGeneration!==Number(match.source_generation))fail("verification_inputs_changed");
 const latest=await getLatestMatchPermissionInputs(db,leagueId,matchId);
 if(input.expectedRevision!==(latest?.revision??0))fail("verification_inputs_changed");
 const competition=await resolveSeasonCompetitionContext(db,leagueId,match);
 const managed=competition.issues.includes("managed_roster_match_integration_pending");
 const issues=managed?competition.issues.filter(x=>!["managed_roster_match_integration_pending","division_roster_size_unconfirmed"].includes(x)):competition.issues;
 if(competition.scoped&&(issues.length||input.format!==competition.policy?.policy.format||input.skillDivision!==match.division||input.players?.some?.(p=>p?.division!==match.division)))fail("competition_roster_unresolved");
 const roster=normalizeRoster(await getMatchPermissionRoster(db,leagueId,match,competition));
 const value={...normalizeInputs(input,match,roster),competitionContext:competitionContextReference(competition)},revision=input.expectedRevision+1;
 const write=await db.prepare("INSERT INTO match_permission_inputs(league_id,match_id,revision,schedule_version,effective_at,source,source_reference,policy_version,actor_tmid_number,reason,inputs_json,recorded_at) SELECT ?,?,?,?,?, 'staff_reviewed',?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM matches m WHERE m.league_id=? AND m.match_id=? AND m.verification_input_revision=? AND m.schedule_version=? AND m.scheduled_start_at=? AND m.status IN('scheduled','played') AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id) AND NOT EXISTS(SELECT 1 FROM match_outcome_events o WHERE o.league_id=m.league_id AND o.match_id=m.match_id)) AND COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0)=? AND COALESCE((SELECT MAX(revision) FROM match_permission_inputs WHERE league_id=? AND match_id=?),0)=? AND EXISTS(SELECT 1 FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active')")
 .bind(leagueId,matchId,revision,input.scheduleVersion,input.effectiveAt,input.sourceReference.trim(),input.policyVersion.trim(),actorTmidNumber,input.reason.trim(),JSON.stringify(value),now,
 leagueId,matchId,input.expectedInputRevision,input.scheduleVersion,input.effectiveAt,leagueId,input.expectedSourceGeneration,leagueId,matchId,input.expectedRevision,leagueId,actorTmidNumber).run();
 if(Number(write?.meta?.changes??0)!==1)fail("verification_inputs_changed");
 return {matchId,revision,source:"staff_reviewed",effectiveAt:input.effectiveAt};
}
export function resolveMatchPermissions(latest,match,rosterRows,competition=null){
 const unknown={revision:latest?.revision??null,applicable:false,format:formatOf(match.division),skillDivision:null,players:[]};
 if(!latest||!same(latest.scope,scopeOf(match))||competition?.scoped&&!same(latest.competitionContext,competitionContextReference(competition)))return unknown;
 let roster;
 try{roster=normalizeRoster(rosterRows);}catch{return unknown;}
 if(!same(roster,sorted(latest.players.map(({tmidNumber,franchiseKey,accountId})=>({tmidNumber,franchiseKey,accountId})))))return unknown;
 return {revision:latest.revision,applicable:true,format:latest.format,skillDivision:latest.skillDivision,players:latest.players,
  source:latest.source,sourceReference:latest.sourceReference,policyVersion:latest.policyVersion,effectiveAt:latest.effectiveAt,recordedAt:latest.recordedAt,
  actorTmidNumber:latest.actorTmidNumber};
}
