import {assignmentCoversScope} from './franchise-access.js';
import {readRosterScrimEligibilityPreview} from "./roster-scrim-eligibility-preview.js";
import {readClassifiedDivisionRoster} from "./classified-division-roster.js";
import {readEligibility,recordReviewedEligibility} from "./competition-eligibility.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster,recordSeasonCompetitionPolicy,recordSeasonDivisionRoster} from "./season-competition-policy.js";
import {issueModerationSuspension,releaseModerationSuspension,listModerationSuspensions} from "./competition-suspensions.js";
import {recordSuspensionMatchCredit} from "./suspension-match-service.js";
import {signSubstitute,releaseSubstitute,extendSubstitute,swapActiveAndSubstitute} from "./substitute-transactions.js";
import {recordReviewedMatchLineup,readLatestMatchLineup} from "./competition-match-lineups.js";
import {recordReviewedMatchPermissionInputs} from "./match-permission-inputs.js";
import {permanentlyReplaceSuspendedPlayer} from "./roster-displacement.js";
import {recordDisplacedEligibility} from "./displaced-eligibility.js";
import {recordReinstatementClearance,reinstateDisplacedPlayer} from "./roster-reinstatement.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const services=Object.freeze({"policy":recordSeasonCompetitionPolicy,"roster":recordSeasonDivisionRoster,"eligibility":recordReviewedEligibility,"suspension-issue":issueModerationSuspension,"suspension-release":releaseModerationSuspension,"substitute-sign":signSubstitute,"substitute-release":releaseSubstitute,"substitute-extend":extendSubstitute,"substitute-swap":swapActiveAndSubstitute,"lineup":recordReviewedMatchLineup,"permission-review":recordReviewedMatchPermissionInputs,"permanent-replacement":permanentlyReplaceSuspendedPlayer,"displaced-eligibility":recordDisplacedEligibility,"reinstatement-clearance":recordReinstatementClearance,"reinstate":reinstateDisplacedPlayer});
const adminActions=new Set(["policy","roster","eligibility","lineup","permission-review","permanent-replacement","displaced-eligibility","reinstatement-clearance","reinstate"]);
export async function dispatchCompetitionControl(db,bucket,{leagueId,actorTmidNumber,action,body}){
 if(!pos(actorTmidNumber)||!body||typeof body!=="object"||Array.isArray(body)||body.input?.confirm!==true)fail("invalid_competition_control");
 if(!Object.hasOwn(services,action)&&action!=="suspension-credit")fail("invalid_competition_control_action");
 const {seasonId,division,franchiseKey,matchId,suspensionId,input}=body;
 const args={leagueId,actorTmidNumber,seasonId,division,franchiseKey,matchId,suspensionId,input};
 if(adminActions.has(action)&&!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 if(action==="suspension-credit"){if(!bucket)fail("competition_control_unavailable");return recordSuspensionMatchCredit(db,bucket,args);}
 return services[action](db,args);
}
export async function readCompetitionControlRoster(db,{leagueId,seasonId,division,access,asOf=Math.floor(Date.now()/1000)}){
 if(![seasonId,division].every(key)||!pos(access?.actorTmidNumber))fail("invalid_competition_control_scope");
 const before=await gen(db,leagueId);
 const [view,eligibility,p,r]=await Promise.all([readClassifiedDivisionRoster(db,{leagueId,seasonId,division,asOf}),readEligibility(db,{leagueId,seasonId,division,asOf}),getSeasonCompetitionPolicy(db,leagueId,seasonId,asOf),getSeasonDivisionRoster(db,leagueId,seasonId,asOf)]);
 if(before!==await gen(db,leagueId)||view.policyRevision!==eligibility.policyRevision||view.rosterRevision!==eligibility.rosterRevision||view.policyRevision!==(p?.revision??null)||view.rosterRevision!==(r?.revision??null))fail("competition_control_context_changed");
 const candidate=p?.policy?.scrimEligibilityPreview?.divisions?.[division]?await readRosterScrimEligibilityPreview(db,{leagueId,seasonId,division,asOf,view}):null;
 if(before!==await gen(db,leagueId))fail("competition_control_context_changed");
 const privileged=access.isAdmin===true;
 const groups=view.groups.flatMap(g=>{
  const whole=privileged||(access.franchiseAssignments??[]).some(a=>assignmentCoversScope(a,g.franchiseKey,seasonId,division));
  const select=rows=>rows.filter(x=>whole||x.tmidNumber===access.actorTmidNumber).map(x=>{
   const e=x.designation==="active"?eligibility.rows.find(y=>y.tmidNumber===x.tmidNumber&&y.franchiseKey===g.franchiseKey&&y.slotKey===x.slotKey):null;
   const pointReview=candidate?.groups.find(y=>y.franchiseKey===g.franchiseKey)?.players.find(y=>y.tmidNumber===x.tmidNumber);
   return {...(pointReview?{scrimEligibilityPreview:pointReview}:{}),tmidNumber:x.tmidNumber,name:x.name,slotKey:x.slotKey??null,designation:x.designation,classification:x.classification,eligible:x.eligible,eligibilitySuspended:x.eligibilitySuspended,moderationSuspended:x.moderationSuspended,competitiveClearance:x.competitiveClearance,playable:x.playable,eligibleThrough:e?.eligibleThrough??x.eligibleThrough??null,daysRemaining:e?.daysRemaining??x.daysRemaining??null,warning:e?.warning??(x.eligible===true&&Number.isInteger(x.daysRemaining)&&x.daysRemaining<7),graceDeadline:x.graceDeadline??null,graceExpired:x.graceExpired??false,signingExpiresAt:x.signing?.expiresAt??null,...(whole?{membershipId:x.membershipId,displacementId:x.displacementId??null,signing:x.signing??null,eligibilityEpoch:e?.eligibilityEpoch??null}:{})};
  });
  const result={franchiseKey:g.franchiseKey,active:select(g.active),substitutes:select(g.substitutes),suspended:select(g.suspended),displaced:select(g.displaced)};
  return whole||[result.active,result.substitutes,result.suspended,result.displaced].some(x=>x.length)?[{...result,...(whole?{capacity:g.capacity,slots:g.slots,substituteSlots:g.substituteSlots,issues:g.issues}:{})}]:[];
 });
 return {seasonId,division,asOf,generation:before,policyRevision:view.policyRevision,rosterRevision:view.rosterRevision,officialEligibilitySource:p?.policy?.eligibility?.method==="reviewed_window"?"reviewed_window":null,scrimPreviewStatus:candidate?.status??"unconfigured",groups,...(privileged?{policy:p,roster:r,issues:view.issues}:{})};
}
export async function readCompetitionControlHistory(db,args){return listModerationSuspensions(db,args);}
export async function readCompetitionControlLineup(db,{leagueId,matchId,actorTmidNumber}){
 if(!key(matchId)||!pos(actorTmidNumber))fail("invalid_competition_control_scope");
 if(!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const before=await gen(db,leagueId);
 const match=await db.prepare("SELECT match_id,season_id,division,home_team_key,away_team_key,round_key,stage,schedule_version,scheduled_start_at,verification_input_revision,status FROM matches WHERE league_id=? AND match_id=?").bind(leagueId,matchId).first();
 if(!match)fail("competition_control_match_not_found");
 const lineup=await readLatestMatchLineup(db,leagueId,matchId);
 if(before!==await gen(db,leagueId))fail("competition_control_context_changed");
 return {match,lineup,generation:before};
}
