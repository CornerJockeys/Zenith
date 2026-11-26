import {publishedLineupFields} from "./covered-slot-accounting.js";
import {buildParticipantResolver} from "./match-evidence-identity.js";
import {isObservationOnly} from "./recorder-journal-parser.js";
import { verifyCupScoring } from "./cup-scoring.js";
// Pure, side-effect-free verification: no parser calls, writes or Discord requests.
// The supplied snapshot MUST be the authoritative match-effective configuration.
const issue=(code,severity,details={})=>({code,severity,...details});
const isList=x=>Array.isArray(x);
const normalized=x=>String(x??"").trim();
export function verifyParsedMatch(parsed,snapshot,submissions=[]) {
  if(!parsed||!isList(parsed.maps))throw new TypeError("invalid_parsed_match");
  if(!snapshot||typeof snapshot!=="object")throw new TypeError("invalid_verification_snapshot");
  if(isObservationOnly(parsed))return {schema:"zenith.verification.v1",matchId:snapshot.match?.matchId??null,configVersion:snapshot.version??null,status:"blocked",findings:[issue("recorder_observation_only","block")]};
  const findings=[];
  const add=(code,severity,details)=>findings.push(issue(code,severity,details));
  const match=snapshot.match??{};
  const config=snapshot.rules??{};
  const teams=snapshot.teams??{};
  const mapRules=snapshot.maps??{};
  const divisionEnabled=config.enforceSkillDivisions===true;
  const required=["matchId","seasonId","homeTeamKey","awayTeamKey",...(divisionEnabled&&!match.skillDivision?["division"]:[])];
  for(const field of required)if(!normalized(match[field]))add("missing_match_config","block",{field});
  const home=normalized(match.homeTeamKey),away=normalized(match.awayTeamKey);
  if(home&&away&&home===away)add("invalid_match_teams","block");
  if(!snapshot.version)add("unversioned_configuration","block");
  const playerEntries=snapshot.players;
  if(!isList(playerEntries))add("missing_player_roster","block");
  const resolve=buildParticipantResolver(isList(playerEntries)?playerEntries:[],{strict:config.strictParticipantIdentity===true});
  const expectedMaps=mapRules.orderedUids;
  const allowed=mapRules.allowedUids;
  if(!isList(expectedMaps)&&!isList(allowed))add("missing_map_configuration","block");
  if(!isList(submissions))add("invalid_submission_configuration","block");
  else {
    const credited=new Set(submissions.filter(s=>s?.status!=="failed"&&s?.archived!==false).map(s=>normalized(s.submittingFranchiseKey)));
    if(!credited.has(home)||!credited.has(away))add("submission_quorum_missing","block",{teamsPresent:[...credited].filter(Boolean)});
    for(const team of credited)if(team&&team!==home&&team!==away)add("unexpected_submitting_team","review",{team});
  }
  if(config.enforceEligibility===true&&!config.playerEligibilityKnown)add("eligibility_not_configured","block");
  if(config.enforceUsage===true&&!config.usageKnown)add("usage_not_configured","block");
  if(!config.formatKnown)add("format_not_configured","block");
  const expectedCount=Number(config.expectedParticipants);
  if(!Number.isInteger(expectedCount)||expectedCount<1)add("expected_participants_unknown","block");
  if(config.expectedRoomMode){
    const observed=normalized(parsed.gameMode);
    if(!observed)add("room_mode_not_recorded","review",{expected:config.expectedRoomMode});
    else if(observed.toLowerCase()!==normalized(config.expectedRoomMode).toLowerCase())
      add("room_mode_mismatch","block",{expected:config.expectedRoomMode,observed});
  }
  const cupReport=config.expectedRoomMode?.toLowerCase()==="cup" ? verifyCupScoring(parsed,config.cup) : null;
  if(cupReport) findings.push(...cupReport.findings);
  if(config.enforceMatchLineup===true){
   const review=snapshot.resolution?.matchLineup;
   if(!review||review.lineup?.matchId!==match.matchId||review.lineup?.seasonId!==match.seasonId||review.lineup?.division!==match.division||review.lineup?.scheduleVersion!==match.scheduleVersion||review.lineup?.scheduledStartAt!==match.scheduledStartAt||review.lineup?.roundKey!==match.roundKey)add("managed_lineup_unconfirmed","block");
   else try{
    publishedLineupFields({snapshot,result:{parserVersion:parsed.format,maps:parsed.maps.map((m,mapIndex)=>({mapIndex,finalPodium:m.finalPodium,rounds:(m.rounds??[]).filter(r=>r.kind==="scoring")}))}},review);
   }catch{add("managed_lineup_field_mismatch","block");}
  }
  const rosterSeen=new Set();
  for(const [mapIndex,map] of parsed.maps.entries()){
    const uid=normalized(map.uid);
    if(isList(expectedMaps)&&uid!==normalized(expectedMaps[mapIndex]))add("map_order_mismatch","review",{mapIndex,actual:uid,expected:expectedMaps[mapIndex]??null});
    if(isList(allowed)&&!allowed.includes(uid))add("map_not_allowed","review",{mapIndex,uid});
    const competitive=(map.rounds??[]).filter(r=>r.kind==="scoring");
    if(config.scoringRoundsPerMap!=null&&competitive.length!==Number(config.scoringRoundsPerMap))add("round_count_mismatch","review",{mapIndex,actual:competitive.length,expected:config.scoringRoundsPerMap});
    if(expectedCount>0&&map.expectedParticipants!==expectedCount)add("participant_count_mismatch","review",{mapIndex,parsed:map.expectedParticipants,expected:expectedCount});
    for(const round of competitive){
     const roundSeen=new Set(),franchiseCounts=new Map();
     for(const p of round.players??[]){
      const identifier=normalized(p.accountId)||normalized(p.wsid)||normalized(p.login)||normalized(p.name);
      const {entry,code}=resolve(p,map.finalPodium??[]);
      if(!entry){add(code,"review",{mapIndex,roundIndex:round.roundIndex,player:identifier||null});continue;}
      const stable=entry.tmidNumber??entry.login??entry.accountId??entry.wsid??normalized(entry.name).toLowerCase();
      if(roundSeen.has(stable)){add("duplicate_round_participant","block",{mapIndex,roundIndex:round.roundIndex,player:identifier});continue;}
      roundSeen.add(stable);rosterSeen.add(stable);
      franchiseCounts.set(entry.franchiseKey,(franchiseCounts.get(entry.franchiseKey)??0)+1);
      if(entry.franchiseKey!==home&&entry.franchiseKey!==away)add("unexpected_franchise","block",{player:identifier,franchiseKey:entry.franchiseKey});
      if(divisionEnabled&&entry.division!==(match.skillDivision??match.division))add("division_mismatch","block",{player:identifier,division:entry.division});
      if(config.enforceModeration===true&&entry.moderationActive!==false)add(entry.moderationActive===true?"moderation_suspended_player":"moderation_clearance_unknown","block",{mapIndex,roundIndex:round.roundIndex,player:identifier});
      if(config.enforceEligibility===true&&entry.eligible!==true)add("ineligible_player","block",{player:identifier});
      if(config.enforceUsage===true&&entry.usageAllowed!==true)add("usage_not_allowed","block",{player:identifier});
     }
     if(Number.isSafeInteger(expectedCount)&&expectedCount>0&&expectedCount%2===0){
      for(const team of [home,away]){
       const observed=franchiseCounts.get(team)??0;
       if(observed>expectedCount/2)add("round_franchise_field_exceeds_expected","block",{mapIndex,roundIndex:round.roundIndex,team,observed,expected:expectedCount/2});
       else if(config.strictParticipantIdentity===true&&observed<expectedCount/2)add("round_franchise_field_unconfirmed","review",{mapIndex,roundIndex:round.roundIndex,team,observed,expected:expectedCount/2});
      }
     }
    }
  }
  if(Number.isInteger(config.mapCount)&&parsed.maps.length!==config.mapCount)add("map_count_mismatch","review",{actual:parsed.maps.length,expected:config.mapCount});
  const status=findings.some(f=>f.severity==="block")?"blocked":findings.length?"review":"pass";
  return {schema:"zenith.verification.v1",matchId:match.matchId??null,configVersion:snapshot.version??null,status,findings,summary:{maps:parsed.maps.length,participatingIdentities:rosterSeen.size,submissions:submissions.length,cupMaps:cupReport?.maps??null}};
}
