import {getPlayerIdentityByDiscord} from './player-identity.js';
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from './season-competition-policy.js';
import {projectRosterActivity,recordRosterActivity,requireRosterActivityAuthority} from './roster-activity.js';
import {readPanelJson} from './testing/panel-http.js';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const generation=async(db,l)=>Number((await db.prepare('SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n').bind(l).first())?.n??0);
const seasonActive=(db,{leagueId,seasonId},now)=>db.prepare("SELECT 1 AS ok FROM seasons WHERE league_id=? AND season_id=? AND status='active' AND (ends_at IS NULL OR ends_at>?)").bind(leagueId,seasonId,now).first();
const teamActive=(db,{leagueId,franchiseKey})=>db.prepare("SELECT 1 AS ok FROM franchises WHERE league_id=? AND franchise_key=? AND status='active'").bind(leagueId,franchiseKey).first();
export async function readRosterActivityDashboard(db,scope,{now=Math.floor(Date.now()/1000)}={}){
 const {leagueId,seasonId,franchiseKey}=scope;
 await requireRosterActivityAuthority(db,scope,now);
 const gen=await generation(db,leagueId);
 const [season,team,policy,roster,latest,locked]=await Promise.all([
  seasonActive(db,scope,now),teamActive(db,scope),
  getSeasonCompetitionPolicy(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId,now),getSeasonDivisionRoster(db,leagueId,seasonId),
  db.prepare("SELECT 1 AS ok FROM competition_match_lineups l JOIN matches m ON m.league_id=l.league_id AND m.match_id=l.match_id WHERE l.league_id=? AND l.season_id=? AND m.status='scheduled' AND m.schedule_version=l.schedule_version AND m.scheduled_start_at>=? LIMIT 1").bind(leagueId,seasonId,now).first()
 ]);
 if(!season||!team)fail('roster_activity_scope_inactive');
 const rule=policy?.policy?.rosterManagement?.inactiveRoster,blockers=[];
 if(!rule||!pos(rule.activationEndsAt))blockers.push('roster_activity_policy_unconfigured');
 if(!roster||roster.policyRevision!==policy?.revision||roster.revision!==latest?.revision||roster.effectiveAt>=now)blockers.push('roster_activity_context_changed');
 if(locked)blockers.push('roster_activity_lineup_locked');
 const groups=[];
 for(const g of roster?.roster?.groups??[]){
  if(g.franchiseKey!==franchiseKey)continue;
  const base=[...blockers];
  if(!policy?.policy?.divisions?.includes(g.division)||!Array.isArray(g.slots))base.push('roster_activity_roster_unconfirmed');
  const players=[];
  for(const [list,designation] of [['players','active'],['inactivePlayers','inactive'],['substitutePlayers','substitute'],['displacedPlayers','displaced']]){
   if(!Array.isArray(g[list]??[]))fail('roster_activity_roster_unconfirmed');
   for(const player of g[list]??[]){
    const action=designation==='active'?'deactivate':designation==='inactive'?'activate':null;
    const issues=action?[...base]:[];
    if(action==='activate'){
     if(rule&&now>=rule.activationEndsAt)issues.push('roster_activity_cutoff_closed');
     if(policy?.policy?.salaryCap?.divisions?.[g.division]?.enforcement!=='roster_transactions')issues.push('roster_activity_salary_cap_unconfigured');
    }
    if(action&&!issues.length){
     try{projectRosterActivity(roster.roster,{division:g.division,franchiseKey,tmidNumber:player.tmidNumber,action});}
     catch(e){if(!/^roster_activity_[a-z_]+$/.test(e.message??''))throw e;issues.push(e.message);}
    }
    if(!pos(player.tmidNumber)||typeof player.name!=='string')fail('roster_activity_roster_unconfirmed');
    players.push({tmidNumber:player.tmidNumber,tmid:'TM'+player.tmidNumber,name:player.name,designation,slotKey:player.slotKey??null,action,canRequest:!!action&&!issues.length,blockers:issues});
   }
  }
  if(players.length>100)fail('roster_activity_roster_unconfirmed');
  groups.push({division:g.division,activeSlots:g.slots?.length??null,players});
 }
 if(groups.length>8)fail('roster_activity_roster_unconfirmed');
 await requireRosterActivityAuthority(db,scope,now);
 if(gen!==await generation(db,leagueId))fail('roster_activity_context_changed');
 return {schema:'zenith.roster-activity-dashboard.v1',seasonId,franchiseKey,asOf:now,policyRevision:policy?.revision??null,rosterRevision:roster?.revision??null,generation:gen,activationEndsAt:rule?.activationEndsAt??null,blockers,groups};
}
const requestKeys=['division','requestId','action','tmidNumber','confirm','expectedPolicyRevision','expectedRosterRevision','expectedGeneration','reason'];
const knownConflicts=['roster_activity_policy_unconfigured','roster_activity_context_changed','roster_activity_roster_unconfirmed','roster_activity_player_unconfirmed','roster_activity_slot_unavailable','roster_activity_duplicate_designation','roster_activity_cutoff_closed','roster_activity_salary_cap_unconfigured','roster_activity_registration_required','roster_activity_slot_history_changed','roster_activity_eligibility_unconfirmed','roster_activity_request_conflict','roster_activity_lineup_locked','roster_activity_scope_inactive','salary_cap_salary_missing','salary_cap_snapshot_required','salary_cap_exceeded','salary_cap_invalid_roster','competition_history_requires_correction','competition_revision_conflict','competition_policy_changed'];
// Outer Activity handler must authenticate the signed league principal with a
// fresh credential for mutations. No actor, roster object or role in JSON.
export async function handleRosterActivityRequest(request,url,db,leagueId,discordUserId,{now=Math.floor(Date.now()/1000)}={}){
 if(!['GET','POST'].includes(request.method))return reply({error:'method_not_allowed'},405);
 if([...url.searchParams.keys()].some(k=>!['seasonId','franchiseKey'].includes(k)||url.searchParams.getAll(k).length!==1))return reply({error:'invalid_roster_activity'},400);
 const seasonId=url.searchParams.get('seasonId'),franchiseKey=url.searchParams.get('franchiseKey');
 if(![seasonId,franchiseKey].every(key))return reply({error:'invalid_roster_activity'},400);
 try{
  const identity=await getPlayerIdentityByDiscord(db,leagueId,discordUserId);
  if(identity?.membershipStatus!=='active'||!pos(identity.tmidNumber))return reply({error:'roster_activity_authority_required'},403);
  const scope={leagueId,seasonId,franchiseKey,actorTmidNumber:identity.tmidNumber};
  await requireRosterActivityAuthority(db,scope,now);
  if(request.method==='GET')return reply(await readRosterActivityDashboard(db,scope,{now}));
  if(!await seasonActive(db,scope,now)||!await teamActive(db,scope))fail('roster_activity_scope_inactive');
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')??''))return reply({error:'invalid_roster_activity'},400);
  const body=await readPanelJson(request,4096).catch(()=>null);
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==requestKeys.length||!requestKeys.every(k=>Object.hasOwn(body,k)))return reply({error:'invalid_roster_activity'},400);
  const {division,...input}=body;
  return reply(await recordRosterActivity(db,{...scope,division,input},{now}));
 }catch(e){
  const code=String(e?.message??'');
  if(code.includes('roster_activity_authority_required'))return reply({error:'roster_activity_authority_required'},403);
  if(['invalid_roster_activity','roster_activity_confirmation_required'].includes(code))return reply({error:code},400);
  const known=knownConflicts.find(k=>code===k||new RegExp('\\b'+k+'\\b').test(code));
  return reply({error:known??'roster_activity_unavailable'},known?409:503);
 }
}
