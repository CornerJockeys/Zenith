import {normalizeSuspensionServicePolicy} from "./suspension-service-policy.js";
import {requireSuspensionAuthority} from "./competition-suspensions.js";
import {readCompetitionEvent} from "./league-competition-events.js";
import {getSeasonCompetitionPolicy,getSeasonDivisionRoster} from "./season-competition-policy.js";
import {validateHistoricalLineup,publishedLineupFields} from "./covered-slot-accounting.js";
const fail=code=>{throw Error(code)};
const pos=n=>Number.isSafeInteger(n)&&n>0;
const text=v=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=500;
const generation=async(db,leagueId)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(leagueId).first())?.n??0);
// Explicit staff-reviewed credit. No usage or participation ledger writes.
// Completion takes effect at review, never retroactively at scheduled start.
export async function recordSuspensionMatchCredit(db,bucket,args,{now=Math.floor(Date.now()/1000)}={}){
 await requireSuspensionAuthority(db,args.leagueId,args.actorTmidNumber,now);
 return recordCredit(db,bucket,args,{now,automatic:false});
}
// Only the internal scheduled processor calls the automatic branch.
async function recordCredit(db,bucket,{leagueId,suspensionId,actorTmidNumber,input},{now,automatic}){
 if(!text(suspensionId)||input?.confirm!==true||!text(input.reason)||!pos(input.eventId)||!text(input.expectedSourceId)||!Number.isSafeInteger(input.expectedGeneration)||input.expectedGeneration<0)fail("invalid_suspension_service");
 if(await generation(db,leagueId)!==input.expectedGeneration)fail("suspension_service_context_changed");
 const term=await db.prepare("SELECT s.*,t.required_matches,t.count_ncp,r.released_at,(SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id) AS served FROM competition_suspensions s JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id LEFT JOIN competition_suspension_releases r ON r.league_id=s.league_id AND r.suspension_id=s.suspension_id WHERE s.league_id=? AND s.suspension_id=?").bind(leagueId,suspensionId).first();
 if(!term||term.tmid_number===actorTmidNumber||term.released_at!=null||term.served>=term.required_matches||term.starts_at>now)fail("suspension_service_not_active");
 const event=await readCompetitionEvent(db,bucket,{leagueId,eventId:input.eventId}),s=event.scope;
 if(event.resultRevision)fail("suspension_service_correction_requires_review");
 if(event.sourceId!==input.expectedSourceId||event.issues.length||s.origin!=="at_source"||!pos(s.scheduledStartAt)||s.scheduledStartAt<term.starts_at||event.sourceRecordedAt<s.scheduledStartAt||event.sourceRecordedAt>now)fail("suspension_service_event_unconfirmed");
 if(event.sourceKind==="ncp"&&term.count_ncp!==1)fail("suspension_service_ncp_disabled");
 if(await db.prepare("SELECT 1 AS found FROM competition_suspension_match_credits WHERE league_id=? AND suspension_id=? AND match_id=?").bind(leagueId,suspensionId,event.matchId).first())fail("suspension_service_duplicate");
 const p=await getSeasonCompetitionPolicy(db,leagueId,s.seasonId,s.scheduledStartAt),r=await getSeasonDivisionRoster(db,leagueId,s.seasonId,s.scheduledStartAt);
 if(!p||!r||r.policyRevision!==p.revision||!p.policy.divisions.includes(s.fixtureDivision))fail("suspension_service_roster_unconfirmed");
 const rule=normalizeSuspensionServicePolicy(p.policy.suspensionService);
 if(automatic&&rule?.mode!=="automatic")fail("suspension_service_automatic_disabled");
 if(event.sourceKind==="ncp"&&rule?.countNcp===false)fail("suspension_service_policy_ncp_disabled");
 if(rule?.overlap==="consecutive"){
  // FIFO by effective start, issuance time, and stable case ID. Eligibility for
  // service is fixed at fixture start, not by the order staff review events.
  const earlier=await db.prepare(`SELECT 1 AS found FROM competition_suspensions s
   JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id
   WHERE s.league_id=? AND s.tmid_number=? AND s.starts_at<=?
   AND (s.starts_at<? OR s.starts_at=? AND (s.recorded_at<? OR s.recorded_at=? AND s.suspension_id<?))
   AND NOT EXISTS(SELECT 1 FROM competition_suspension_releases r WHERE r.league_id=s.league_id AND r.suspension_id=s.suspension_id AND r.released_at<=?)
   AND (SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id AND c.recorded_at<=?)<t.required_matches LIMIT 1`).bind(leagueId,term.tmid_number,s.scheduledStartAt,term.starts_at,term.starts_at,term.recorded_at,term.recorded_at,term.suspension_id,s.scheduledStartAt,s.scheduledStartAt).first();
  const other=await db.prepare("SELECT 1 AS found FROM competition_suspension_match_credits c JOIN competition_suspensions s ON s.league_id=c.league_id AND s.suspension_id=c.suspension_id WHERE c.league_id=? AND c.match_id=? AND s.tmid_number=? LIMIT 1").bind(leagueId,event.matchId,term.tmid_number).first();
  if(earlier||other)fail("suspension_service_consecutive_case_required");
 }
 // Initial service rule: historical active designation even when occupancy was relieved.
 const designations=r.roster.groups.filter(g=>g.division===s.fixtureDivision&&[s.homeTeamKey,s.awayTeamKey].includes(g.franchiseKey)).flatMap(g=>[...(g.players??[]).filter(x=>g.slots?.some(z=>z.slotKey===x.slotKey&&z.membershipId===x.membershipId)),...(g.displacedPlayers??[]).filter(x=>x.displacedAt<=s.scheduledStartAt&&g.slots?.some(z=>z.slotKey===x.slotKey))].filter(x=>x.tmidNumber===term.tmid_number).map(x=>({...x,franchiseKey:g.franchiseKey})));
 if(designations.length!==1)fail("suspension_service_roster_unconfirmed");
 const member=designations[0];
 const membership=await db.prepare("SELECT 1 AS found FROM season_roster_memberships WHERE league_id=? AND season_id=? AND membership_id=? AND tmid_number=? AND franchise_key=? AND joined_at<=? AND (left_at IS NULL OR left_at>?)").bind(leagueId,s.seasonId,member.membershipId,term.tmid_number,member.franchiseKey,s.scheduledStartAt,s.scheduledStartAt).first();
 if(!membership)fail("suspension_service_roster_unconfirmed");
 if(event.sourceKind==="publication"){
  if(event.source.method!=="normal"||event.source.verifierStatus!=="pass")fail("suspension_service_publication_unconfirmed");
  const frozen=event.snapshot?.resolution?.matchLineup,ref=event.snapshot?.resolution?.competitionContext;
  if(ref?.policyRevision!==p.revision||ref?.rosterRevision!==r.revision||JSON.stringify(event.snapshot.competitionPolicy)!==JSON.stringify(p.policy))fail("suspension_service_lineup_unconfirmed");
  const row=await db.prepare("SELECT revision,lineup_json,recorded_at FROM competition_match_lineups WHERE league_id=? AND match_id=? AND revision=?").bind(leagueId,event.matchId,frozen?.revision??0).first();
  if(!row)fail("suspension_service_lineup_unconfirmed");
  const review={revision:row.revision,lineup:JSON.parse(row.lineup_json),recordedAt:row.recorded_at};
  validateHistoricalLineup(event,p,r,review);
  const actual=publishedLineupFields(event,review);
  if(actual.some(m=>m.tmidNumbers.includes(term.tmid_number)))fail("suspension_service_player_participated");
 }else if(event.sourceKind!=="ncp")fail("suspension_service_event_unconfirmed");
 const w=await db.prepare("INSERT INTO competition_suspension_match_credits(league_id,suspension_id,match_id,event_id,actor_tmid_number,policy_revision,roster_revision,franchise_key,slot_key,expected_generation,recorded_at,reason,execution_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(leagueId,suspensionId,event.matchId,event.eventId,actorTmidNumber,p.revision,r.revision,member.franchiseKey,member.slotKey,input.expectedGeneration,now,input.reason.trim(),automatic?"automatic":"staff").run();
 if(Number(w.meta?.changes??0)!==1)fail("suspension_service_context_changed");
 return {suspensionId,eventId:event.eventId,matchId:event.matchId,servedMatches:term.served+1,remainingMatches:term.required_matches-term.served-1,recordedAt:now};
}


// Internal, opt-in reconciliation worker. Candidate discovery is bounded per
// invocation; durable backoff prevents a blocked candidate monopolizing a batch.
export async function processAutomaticSuspensionService(env,db,bucket,leagueId,{now=Math.floor(Date.now()/1000),limit=8}={}){
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env?.ZENITH_AUTO_SUSPENSION_SERVICE_ENABLED!=="true"||!db||!bucket)return {examined:0,credited:0,deferred:0};
 if(!pos(now)||!pos(limit)||limit>20)fail("invalid_suspension_service_batch");
 const candidates=(await db.prepare(`SELECT s.suspension_id,e.event_id,e.source_id,COALESCE(a.attempt_count,0) AS attempts
 FROM competition_suspensions s JOIN competition_suspension_match_terms t ON t.league_id=s.league_id AND t.suspension_id=s.suspension_id
 JOIN league_competition_events e ON e.league_id=s.league_id AND e.scope_origin='at_source' AND e.scheduled_start_at>=s.starts_at AND e.source_recorded_at BETWEEN e.scheduled_start_at AND ?
 JOIN season_competition_policies p ON p.league_id=e.league_id AND p.season_id=e.season_id AND p.revision=(SELECT revision FROM season_competition_policies WHERE league_id=e.league_id AND season_id=e.season_id AND effective_at<=e.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 JOIN season_division_rosters r ON r.league_id=e.league_id AND r.season_id=e.season_id AND r.revision=(SELECT revision FROM season_division_rosters WHERE league_id=e.league_id AND season_id=e.season_id AND effective_at<=e.scheduled_start_at ORDER BY effective_at DESC LIMIT 1)
 LEFT JOIN suspension_service_attempts a ON a.league_id=s.league_id AND a.suspension_id=s.suspension_id AND a.event_id=e.event_id
 WHERE s.league_id=? AND s.starts_at<=? AND COALESCE(a.next_attempt_at,0)<=?
 AND json_extract(p.policy_json,'$.suspensionService.mode')='automatic'
 AND (e.source_kind='publication' OR e.source_kind='ncp' AND t.count_ncp=1 AND json_extract(p.policy_json,'$.suspensionService.countNcp')=1)
 AND NOT EXISTS(SELECT 1 FROM competition_suspension_releases x WHERE x.league_id=s.league_id AND x.suspension_id=s.suspension_id)
 AND (SELECT count(*) FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id)<t.required_matches
 AND NOT EXISTS(SELECT 1 FROM competition_suspension_match_credits c WHERE c.league_id=s.league_id AND c.suspension_id=s.suspension_id AND c.match_id=e.match_id)
 AND EXISTS(SELECT 1 FROM json_each(r.roster_json,'$.groups') g JOIN json_each(json_array(json_extract(g.value,'$.players'),COALESCE(json_extract(g.value,'$.displacedPlayers'),json('[]')))) collection JOIN json_each(collection.value) player
 WHERE json_extract(g.value,'$.division')=e.fixture_division AND json_extract(g.value,'$.franchiseKey') IN(e.home_team_key,e.away_team_key) AND json_extract(player.value,'$.tmidNumber')=s.tmid_number)
 ORDER BY COALESCE(a.next_attempt_at,0),e.scheduled_start_at,e.event_id,s.starts_at,s.recorded_at,s.suspension_id LIMIT ?`).bind(now,leagueId,now,now,limit).all()).results??[];
 let credited=0,deferred=0;
 for(const x of candidates){
  try{
   await recordCredit(db,bucket,{leagueId,suspensionId:x.suspension_id,actorTmidNumber:null,input:{confirm:true,eventId:x.event_id,expectedSourceId:x.source_id,expectedGeneration:await generation(db,leagueId),reason:"Automatic official suspension service"}},{now,automatic:true});
   credited++;
  }catch(error){
   const message=String(error?.message??"");
   const code=/^suspension_service_[a-z_]+$/.test(message)?message:"suspension_service_retry_required";
   const delay=Math.min(86400,300*2**Math.min(9,x.attempts));
   await db.prepare("INSERT INTO suspension_service_attempts(league_id,suspension_id,event_id,attempt_count,next_attempt_at,last_code) VALUES(?,?,?,1,?,?) ON CONFLICT(league_id,suspension_id,event_id) DO UPDATE SET attempt_count=attempt_count+1,next_attempt_at=MAX(next_attempt_at,excluded.next_attempt_at),last_code=excluded.last_code").bind(leagueId,x.suspension_id,x.event_id,now+delay,code).run();
   deferred++;
  }
 }
 return {examined:candidates.length,credited,deferred};
}
