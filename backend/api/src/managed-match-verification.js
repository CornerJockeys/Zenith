import {readLatestMatchLineup,validateEffectiveMatchLineup} from "./competition-match-lineups.js";
import {validateHistoricalLineup} from "./covered-slot-accounting.js";
import {readEligibility} from "./competition-eligibility.js";
import {readMatchModerationState} from "./competition-suspensions.js";
import {readPlayoffQualification} from "./competition-permissions.js";
export const usesManagedMatchRoster=c=>c.issues.includes("managed_roster_match_integration_pending");
// The ordinary roster resolver deliberately remains fail closed. Only this
// dedicated match-specific read can replace its managed-roster placeholder.
export async function resolveManagedMatchVerification(db,leagueId,match,competition){
 if(!usesManagedMatchRoster(competition))return null;
 const issues=competition.issues.filter(x=>!["managed_roster_match_integration_pending","division_roster_size_unconfirmed"].includes(x));
 const blocked=(code)=>({issues:[...new Set([...issues,code])],matchLineup:null,players:[],moderation:null,playoff:null});
 if(issues.length)return blocked("managed_lineup_unconfirmed");
 const {policy,roster}=competition,asOf=match.scheduled_start_at;
 const review=await readLatestMatchLineup(db,leagueId,match.match_id);
 if(!review)return blocked("managed_lineup_missing");
 const event={matchId:match.match_id,scope:{origin:"at_source",seasonId:match.season_id,fixtureDivision:match.division,stage:match.stage,roundKey:match.round_key,scheduleVersion:match.schedule_version,scheduledStartAt:asOf,homeTeamKey:match.home_team_key,awayTeamKey:match.away_team_key}};
 let lineup;
 try{lineup=validateHistoricalLineup(event,policy,roster,review);}catch{return blocked("managed_lineup_stale");}
 const eligibility=await readEligibility(db,{leagueId,seasonId:match.season_id,division:match.division,asOf});
 let fresh;
 try{
  fresh=await validateEffectiveMatchLineup(db,{leagueId,match,policy,roster,eligibility,maps:lineup.maps.map(m=>({mapIndex:m.mapIndex,players:m.players.map(({franchiseKey,activeSlotKey,tmidNumber})=>({franchiseKey,activeSlotKey,tmidNumber}))})),reviewedSubstitutes:lineup.reviewedSubstitutes});
 }catch(e){
  if(typeof e?.message==="string"&&/^lineup_[a-z_]+$/.test(e.message))return blocked(e.message);
  throw e;
 }
 if(JSON.stringify(fresh)!==JSON.stringify(lineup))return blocked("managed_lineup_stale");
 const chosen=new Map(lineup.maps.flatMap(m=>m.players).map(p=>[p.tmidNumber,p]));
 const rows=[...chosen.values()].sort((a,b)=>a.tmidNumber-b.tmidNumber).map(x=>{
  const g=roster.roster.groups.find(g=>g.franchiseKey===x.franchiseKey&&g.division===match.division);
  const member=(x.designation==="substitute"?g.substitutePlayers:g.players).find(p=>p.membershipId===x.membershipId);
  return {tmid_number:x.tmidNumber,tm_name:member.name,tm_account_id:x.accountId,franchise_key:x.franchiseKey,slot_key:x.activeSlotKey,division:match.division,status:"historical",membership_status:"reviewed",designation:x.designation,rosterSlotKey:x.rosterSlotKey};
 });
 const moderation=await readMatchModerationState(db,{leagueId,asOf,rosterRows:rows});
 if(!moderation||moderation.rows.some(x=>x.moderationActive!==false))return blocked("managed_lineup_moderation_unconfirmed");
 const playoff=policy.policy.playoffs?.playoffStages.includes(match.stage)?await readPlayoffQualification(db,{leagueId,match,competition:{...competition,players:rows}}):null;
 if(playoff&&(!playoff.complete||rows.some(x=>playoff.rows.find(y=>y.tmidNumber===x.tmid_number)?.qualified!==true)))return blocked("managed_lineup_playoff_unconfirmed");
 const players=rows.map(r=>({tmidNumber:r.tmid_number,name:r.tm_name,login:r.tm_account_id,franchiseKey:r.franchise_key,slotKey:r.slot_key,division:r.division,eligible:true,usageAllowed:policy.policy.verification?.enforceUsage===true?true:null,moderationActive:false,rosterStatus:r.status,membershipStatus:r.membership_status,designation:r.designation,rosterSlotKey:r.rosterSlotKey}));
 return {issues,matchLineup:{revision:review.revision,lineup},players,moderation,playoff};
}
