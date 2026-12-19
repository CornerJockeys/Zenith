import {readMatchPickBanMapLock} from "./match-pick-ban-team.js";
import {resolveMatchSalaryVerification} from "./match-salary-verification.js";
import {resolveManagedMatchVerification} from "./managed-match-verification.js";
import {readMatchModerationState} from "./competition-suspensions.js";
import {resolveCalculatedMatchPermissions,combineCalculatedPermissions} from "./competition-permissions.js";
import {resolveSeasonCompetitionContext,competitionContextReference} from "./season-competition-policy.js";
import {readExpectedMatchRoom} from "./match-evidence-identity.js";
import {getLatestMatchPermissionInputs,getMatchPermissionRoster,resolveMatchPermissions} from "./match-permission-inputs.js";
// Read-only resolver: produce a match-effective verification snapshot from current D1.
// Historical snapshots must eventually be persisted when match rules are locked.
import { getLeagueSettings } from "./league-config.js";
export async function resolveMatchVerificationSnapshot(db,leagueId,matchId) {
  if(!db)throw new TypeError("database_required");
  const match=await db.prepare("SELECT match_id,season_id,division,home_team_key,away_team_key,stage,round_key,scheduled_start_at,schedule_version,updated_at FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
  if(!match)return null;
  const mapRows=await db.prepare(`SELECT lm.map_uid,sm.slot_order,sm.round_key FROM season_maps sm JOIN league_maps lm ON lm.league_id=sm.league_id AND lm.map_id=sm.map_id WHERE sm.league_id=? AND sm.season_id=? AND sm.status='active' AND lm.status='active' AND (sm.round_key=? OR sm.round_key='') ORDER BY CASE WHEN sm.round_key=? THEN 0 ELSE 1 END,sm.slot_order, lm.map_uid`).bind(leagueId,match.season_id,match.round_key,match.round_key).all();
  const mapCandidates=mapRows.results??[];
  const specific=mapCandidates.filter(row=>row.round_key===match.round_key);
  const pickBan=await readMatchPickBanMapLock(db,{leagueId,matchId,scheduleVersion:match.schedule_version??null,seasonId:match.season_id,scheduledStartAt:match.scheduled_start_at??null,homeTeamKey:match.home_team_key,awayTeamKey:match.away_team_key});
  const ordered=pickBan?pickBan.status==='locked'?pickBan.orderedMapUids:[]:(specific.length?specific:mapCandidates).map(row=>row.map_uid).filter(Boolean);
  // Membership establishes team association, not eligibility or usage permissions.
  // Include ended members who were rostered at scheduled start to avoid treating
  // post-match roster departures as if the player never belonged to the team.
  const asOf=match.scheduled_start_at??null;
  const competition=await resolveSeasonCompetitionContext(db,leagueId,match);
  const managed=await resolveManagedMatchVerification(db,leagueId,match,competition);
  const salaryVerification=await resolveMatchSalaryVerification(db,leagueId,match,competition);
  const contextIssues=[...(managed?managed.issues:competition.issues),...(salaryVerification?.issues??[])];
  const rosterRows=await getMatchPermissionRoster(db,leagueId,match,competition);
  const moderation=managed?managed.moderation:await readMatchModerationState(db,{leagueId,asOf,rosterRows});
  const moderationById=new Map((moderation?.rows??[]).map(r=>[r.tmidNumber,r.moderationActive]));
  const permissions=resolveMatchPermissions(await getLatestMatchPermissionInputs(db,leagueId,matchId),match,rosterRows,competition);
  const calculated=await resolveCalculatedMatchPermissions(db,leagueId,match,competition);
  const byTmid=new Map(permissions.players.map(p=>[p.tmidNumber,p]));
  const players=managed?managed.players:rosterRows.map(row=>{
    const p=byTmid.get(Number(row.tmid_number));
    return {tmidNumber:Number(row.tmid_number),name:String(row.tm_name),login:String(row.tm_account_id),
      franchiseKey:String(row.franchise_key),slotKey:row.slot_key??null,division:competition.scoped?row.division??null:p?.division??null,...combineCalculatedPermissions(p,calculated,Number(row.tmid_number)),moderationActive:moderationById.get(Number(row.tmid_number))??null,rosterStatus:String(row.status),membershipStatus:String(row.membership_status)};
  });
  // Managed lineup clearance is necessary, but a matching explicit staff
  // denial cannot be overridden by calculated clearance or a positive plan.
  // Absent/null inputs do not require a second staff attestation.
  if(managed&&permissions.applicable&&players.some(p=>{
   const reviewed=byTmid.get(p.tmidNumber);
   return reviewed&&(reviewed.eligible===false||reviewed.usageAllowed===false||reviewed.division!==null&&reviewed.division!==p.division);
  }))contextIssues.push("managed_lineup_staff_permission_denied");
  const policy=competition.policy?.policy;
  const settings=competition.scoped?{
   "verification.enforce_skill_divisions":true,"verification.enforce_eligibility":policy?.verification?.enforceEligibility??null,"verification.enforce_usage":policy?.verification?.enforceUsage??null,
   "match.format.mode":policy?.scoring?.mode??null,"match.format.map_count":policy?.scoring?.mapCount??null,
   "match.cup.finalist_threshold":policy?.scoring?.cup?.finalistThreshold??null,"match.cup.points_distribution":policy?.scoring?.cup?.pointsDistribution??null,"match.cup.finish_timeout":policy?.scoring?.cup?.finishTimeout??null,"match.cup.winners_required":policy?.scoring?.cup?.winnersRequired??null
  }:await getLeagueSettings(db,leagueId);
  const divisionEnabled=settings["verification.enforce_skill_divisions"]===true;
  const enforceEligibility=!!managed||settings["verification.enforce_eligibility"]===true||calculated?.playoffEnabled===true;
  const enforceUsage=settings["verification.enforce_usage"]===true;
  const mode=settings["match.format.mode"], mapCount=settings["match.format.map_count"];
  const finalistThreshold=settings["match.cup.finalist_threshold"],pointsDistribution=settings["match.cup.points_distribution"],finishTimeout=settings["match.cup.finish_timeout"],winnersRequired=settings["match.cup.winners_required"];
  // Only explicit format keys establish the field size. Skill division alone does not.
  const format=competition.scoped?policy?.format??null:permissions.format;
  const skillDivision=competition.scoped?(policy?.divisions.includes(match.division)?match.division:null):permissions.skillDivision;
  const expectedParticipants={"2v2":4,"3v3":6}[format]??null;
  const eligibilityKnown=(managed?!!managed.matchLineup:permissions.applicable)&&players.length>0&&players.every(p=>typeof p.eligible==="boolean");
  const usageKnown=(managed?!!managed.matchLineup:permissions.applicable)&&players.length>0&&players.every(p=>typeof p.usageAllowed==="boolean");
  const skillKnown=(competition.scoped?contextIssues.length===0:permissions.applicable)&&!!skillDivision&&players.length>0&&players.every(p=>p.division===skillDivision);
  const formatKnown=typeof mode==="string"&&mode.length>0&&Number.isSafeInteger(mapCount)&&mapCount>=1&&mapCount<=100&&
    ["verification.enforce_skill_divisions","verification.enforce_eligibility","verification.enforce_usage"].every(k=>typeof settings[k]==="boolean")&&
    (mode.toLowerCase()!=="cup"||(Number.isSafeInteger(finalistThreshold)&&finalistThreshold>0&&typeof pointsDistribution==="string"&&/^\d+(,\d+)+$/.test(pointsDistribution)&&Number.isSafeInteger(finishTimeout)&&finishTimeout>=0&&Number.isSafeInteger(winnersRequired)&&winnersRequired>0));
  const unresolved=[...contextIssues,...(pickBan?.status==='unresolved'?[pickBan.issue]:[]),...(pickBan?.status==='locked'&&pickBan.orderedMapUids.length!==mapCount?['pick_ban_map_count_changed']:[]),...(!moderation?["player_moderation"]:[]),...(enforceEligibility&&!eligibilityKnown?["player_eligibility"]:[]),...(enforceUsage&&!usageKnown?["player_usage"]:[]),...(divisionEnabled&&!skillKnown?["player_skill_division"]:[]),...(expectedParticipants==null?["participant_count"]:[]),...(asOf==null?["match_start_time"]:[]),...(players.length===0?["eligible_roster"]:[]),...(!ordered.length?["map_pool"]:[]),...(!formatKnown?["format_settings"]:[])];
  if(expectedParticipants!=null&&[match.home_team_key,match.away_team_key].some(team=>players.filter(p=>p.franchiseKey===team).length<expectedParticipants/2))unresolved.push("insufficient_roster");
  if(new Set(players.map(p=>p.tmidNumber)).size!==players.length||new Set(players.map(p=>p.login)).size!==players.length||players.some(p=>!p.login||p.login==="null"||p.login==="undefined"))unresolved.push("ambiguous_roster_identity");
  const expectedRoom=await readExpectedMatchRoom(db,leagueId,matchId);
  const snapshot={
    expectedRoom,
    version:null, // Never manufacture a historical configuration version.
    match:{matchId:match.match_id,seasonId:match.season_id,division:match.division,format,skillDivision,homeTeamKey:match.home_team_key,awayTeamKey:match.away_team_key,stage:match.stage,roundKey:match.round_key,scheduleVersion:Number(match.schedule_version),scheduledStartAt:asOf},
    rules:{strictParticipantIdentity:true,enforceModeration:true,...(managed?{enforceMatchLineup:true}:{}),enforceSkillDivisions:divisionEnabled,enforceEligibility,enforceUsage,formatKnown,expectedRoomMode:mode,cup:{finalistThreshold,pointsDistribution,finishTimeout,winnersRequired},playerEligibilityKnown:eligibilityKnown,usageKnown:usageKnown,expectedParticipants,mapCount},
    maps:ordered.length?pickBan?.status==='locked'?{orderedUids:[...ordered]}:{allowedUids:[...new Set(ordered)]}:{},
    players,
    competitionPolicy:competition.scoped?policy??null:null,
    resolution:{moderation,...(pickBan?{pickBan}:{}),...(salaryVerification?{salaryVerification}:{}),...(managed?{matchLineup:managed.matchLineup,managedPlayoff:managed.playoff}:{}),calculatedPermissions:calculated,competitionContext:competitionContextReference(competition),source:"current_d1",historicalSnapshot:false,matchUpdatedAt:match.updated_at,permissionInputs:{revision:permissions.revision,applicable:permissions.applicable,source:permissions.source??null,sourceReference:permissions.sourceReference??null,policyVersion:permissions.policyVersion??null,effectiveAt:permissions.effectiveAt??null,recordedAt:permissions.recordedAt??null,actorTmidNumber:permissions.actorTmidNumber??null},unresolved},
  };
  return snapshot;
}
