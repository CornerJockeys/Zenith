// Internal source adapter. Consumers must distinguish evidence from policy-derived facts.
// No access to current rosters/rules, no fallback to raw uploads, no result mutation.
import {readDerivedJson} from "./replay-derived-storage.js";
const fail=code=>{throw Error(code)};
const nonempty=v=>typeof v==="string"&&v.length>0;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const scope=e=>({seasonId:e.season_id,stage:e.stage,roundKey:e.round_key,fixtureDivision:e.fixture_division,homeTeamKey:e.home_team_key,awayTeamKey:e.away_team_key,scheduleVersion:e.schedule_version,scheduledStartAt:e.scheduled_start_at,origin:e.scope_origin});
const descriptor=e=>({eventId:Number(e.event_id),leagueId:e.league_id,matchId:e.match_id,sourceKind:e.source_kind,sourceId:e.replacement_id??e.source_id,...(e.replacement_id?{originalSourceId:e.source_id,resultRevision:e.replacement_revision}:{}),sourceRecordedAt:e.source_recorded_at,indexedAt:e.indexed_at,scope:scope(e)});
export async function listCompetitionEvents(db,{leagueId,afterEventId=0,throughEventId=null,limit=50,seasonId=null,division=null,stage=null}){
 if(!db||!nonempty(leagueId)||!Number.isSafeInteger(afterEventId)||afterEventId<0||!Number.isSafeInteger(limit)||limit<1||limit>100||throughEventId!==null&&(!Number.isSafeInteger(throughEventId)||throughEventId<afterEventId))fail("invalid_competition_cursor");
 const max=throughEventId??Math.max(afterEventId,Number((await db.prepare("SELECT COALESCE(MAX(event_id),0) AS n FROM league_competition_events WHERE league_id=?").bind(leagueId).first())?.n??0));
 const filters=[["season_id",seasonId],["fixture_division",division],["stage",stage]].filter(([,v])=>v!==null);
 if(filters.some(([,v])=>!nonempty(v)))fail("invalid_competition_cursor");
 const rows=(await db.prepare("SELECT e.*,r.replacement_id,r.revision AS replacement_revision FROM league_competition_events e LEFT JOIN current_match_result_replacements r ON r.event_id=e.event_id WHERE e.league_id=? AND e.event_id>? AND e.event_id<=?"+filters.map(([k])=>" AND (e."+k+"=? OR e."+k+" IS NULL)").join("")+" ORDER BY e.event_id LIMIT ?").bind(leagueId,afterEventId,max,...filters.map(([,v])=>v),limit+1).all()).results??[];
 const events=rows.slice(0,limit).map(descriptor);
 return {schema:"zenith.competition-feed.v1",throughEventId:max,events,nextAfterEventId:events.at(-1)?.eventId??afterEventId,hasMore:rows.length>limit};
}
export async function readCompetitionEvent(db,bucket,{leagueId,eventId}){
 if(!db||!nonempty(leagueId)||!positive(eventId))fail("invalid_competition_event");
 const e=await db.prepare("SELECT e.*,r.replacement_id,r.revision AS replacement_revision FROM league_competition_events e LEFT JOIN current_match_result_replacements r ON r.event_id=e.event_id WHERE e.league_id=? AND e.event_id=?").bind(leagueId,eventId).first();
 if(!e)fail("competition_event_not_found");
 const base={schema:"zenith.competition-input.v1",...descriptor(e)};
 const count=await db.prepare("SELECT COUNT(*) AS n FROM league_competition_events WHERE league_id=? AND match_id=?").bind(leagueId,e.match_id).first();
 const issues=[];
 if(await db.prepare("SELECT 1 AS held FROM current_competition_correction_holds WHERE league_id=? AND target_kind='match' AND target_id=?").bind(leagueId,e.match_id).first())issues.push("competition_correction_held");
 if(Number(count?.n)!==1)issues.push("multiple_official_sources");
 if(e.scope_origin!=="at_source")issues.push("historical_fixture_scope_unknown");
 if(e.source_kind==="publication"){
  const original=await db.prepare("SELECT * FROM match_publications WHERE league_id=? AND match_id=? AND publication_id=?").bind(leagueId,e.match_id,e.source_id).first();
  if(!original||original.published_at!==e.source_recorded_at)fail("competition_publication_source_mismatch");
  const replacement=e.replacement_id?await db.prepare("SELECT * FROM match_result_replacements WHERE league_id=? AND match_id=? AND replacement_id=? AND event_id=?").bind(leagueId,e.match_id,e.replacement_id,eventId).first():null;
  if(e.replacement_id&&!replacement)fail("competition_replacement_missing");
  const p=replacement?{...replacement,publication_id:replacement.replacement_id,publication_method:replacement.publication_method,execution_mode:"staff",verifier_status:replacement.verifier_status}:original;
  if(replacement&&replacement.config_version!==original.config_version)fail("competition_replacement_scope_mismatch");
  const snap=await db.prepare("SELECT snapshot_id,snapshot_json,version FROM match_verification_snapshots WHERE league_id=? AND match_id=? AND CAST(version AS TEXT)=?").bind(leagueId,e.match_id,p.config_version).first();
  if(!snap)fail("competition_snapshot_missing");
  const snapshot=JSON.parse(snap.snapshot_json),m=snapshot.match??{};
  if(m.matchId!==e.match_id||!nonempty(m.seasonId)||!nonempty(m.homeTeamKey)||!nonempty(m.awayTeamKey)||m.homeTeamKey===m.awayTeamKey)fail("competition_snapshot_scope_mismatch");
  if(e.scope_origin==="at_source"&&(m.seasonId!==e.season_id||m.homeTeamKey!==e.home_team_key||m.awayTeamKey!==e.away_team_key||
   (m.scheduleVersion!=null&&m.scheduleVersion!==e.schedule_version)||(m.scheduledStartAt!=null&&m.scheduledStartAt!==e.scheduled_start_at)||(m.stage!=null&&m.stage!==e.stage)||(m.roundKey!=null&&m.roundKey!==e.round_key)||(m.division!=null&&m.division!==e.fixture_division)))fail("competition_snapshot_scope_mismatch");
  if(m.scheduleVersion==null||m.scheduledStartAt==null||m.roundKey==null||m.stage==null)issues.push("snapshot_historical_scope_incomplete");
  if(!nonempty(p.result_object_key)||! /^[a-f0-9]{64}$/.test(p.result_sha256??""))fail("competition_publication_pointer_missing");
  const expected=["leagues",encodeURIComponent(leagueId),"seasons",encodeURIComponent(m.seasonId),"matches",encodeURIComponent(e.match_id),"published",encodeURIComponent(replacement?"replacement-"+replacement.revision:String(p.verification_revision)),p.result_sha256+".json"].join("/");
  if(p.result_object_key!==expected)fail("competition_publication_pointer_mismatch");
  const result=await readDerivedJson(bucket,{key:p.result_object_key,sha256:p.result_sha256,legacyJson:null});
  if(result?.schema!=="zenith.published-match.v1"||result.matchId!==e.match_id||result.seasonId!==m.seasonId||result.teams?.home!==m.homeTeamKey||result.teams?.away!==m.awayTeamKey||result.configVersion!==p.config_version||result.sourceSubmissionId!==p.source_submission_id||result.publicationMethod!==p.publication_method||!Array.isArray(result.maps)||!result.maps.length)fail("competition_publication_payload_mismatch");
  if(result.executionMode!=null&&result.executionMode!==p.execution_mode)fail("competition_publication_payload_mismatch");
  if(replacement&&p.publication_method==="administrative_push"){const review=JSON.parse(replacement.review_json),adjudication=JSON.parse(replacement.adjudication_json);if(review.adjudication?.selected?.status!=="pass"||JSON.stringify(review.adjudication)!==JSON.stringify(adjudication)||review.verifierStatus!==p.verifier_status||review.publicationMethod!==p.publication_method||adjudication.selected.primarySubmissionId!==p.source_submission_id)fail("competition_adjudication_integrity_failure");}
  if(replacement&&(result.sourceRawSha256!==replacement.source_raw_sha256||result.resultRevision!==replacement.revision||result.previousSourceId!==replacement.previous_source_id||result.originalSourceId!==original.publication_id))fail("competition_replacement_payload_mismatch");
  const history=await db.prepare("SELECT status,config_version,input_revision FROM match_verification_history WHERE league_id=? AND match_id=? AND case_id=? AND revision=?").bind(leagueId,e.match_id,p.verification_case_id,p.verification_revision).first();
  if(!history||history.config_version!==p.config_version||history.input_revision!==p.input_revision||replacement&&history.status!==p.verifier_status)fail("competition_verification_history_mismatch");
  return {...base,issues,source:{publicationId:p.publication_id,...(replacement?{originalPublicationId:original.publication_id,resultRevision:replacement.revision,previousSourceId:replacement.previous_source_id,adjudicated:replacement.publication_method==="administrative_push"}:{}),method:p.publication_method,executionMode:p.execution_mode,verifierStatus:p.verifier_status,caseId:p.verification_case_id,verificationRevision:p.verification_revision,configVersion:p.config_version,sourceSubmissionId:p.source_submission_id,resultSha256:p.result_sha256,snapshotId:snap.snapshot_id},snapshot:{...snapshot,version:String(snap.version)},result};
 }
 const withdrawal=await db.prepare("SELECT proposal_id,recorded_at FROM ncp_withdrawal_decisions WHERE league_id=? AND match_id=? AND event_id=?").bind(leagueId,e.match_id,eventId).first();
 if(withdrawal)issues.push("ncp_withdrawn_unresolved");
 const n=await db.prepare("SELECT o.source_id,o.penalized_team_key,o.created_at,c.schedule_version,c.status,c.penalized_team_key AS case_team,c.resolved_at FROM match_outcome_events o JOIN match_ncp_cases c ON c.case_id=o.source_id AND c.league_id=o.league_id AND c.match_id=o.match_id WHERE o.league_id=? AND o.match_id=? AND o.source_id=? AND o.outcome_type='ncp'").bind(leagueId,e.match_id,e.source_id).first();
 if(!n||n.created_at!==e.source_recorded_at||n.status!=="processed"||n.case_team!==n.penalized_team_key)fail("competition_ncp_source_mismatch");
 if(e.scope_origin==="at_source"&&(n.schedule_version!==e.schedule_version||![e.home_team_key,e.away_team_key].includes(n.penalized_team_key)))fail("competition_ncp_scope_mismatch");
 const votes=(await db.prepare("SELECT team_key,actor_tmid_number,response,responded_at FROM match_ncp_votes WHERE league_id=? AND case_id=? ORDER BY team_key").bind(leagueId,n.source_id).all()).results??[];
 if(votes.length!==2||votes.some(v=>v.response!=="accepted")||new Set(votes.map(v=>v.actor_tmid_number)).size!==2||e.scope_origin==="at_source"&&![e.home_team_key,e.away_team_key].every(t=>votes.some(v=>v.team_key===t)))issues.push("ncp_bilateral_authority_unconfirmed");
 return {...base,issues,source:{caseId:n.source_id,penalizedTeamKey:n.penalized_team_key,scheduleVersion:n.schedule_version,resolvedAt:n.resolved_at,votes,...(withdrawal?{withdrawn:true,withdrawalProposalId:withdrawal.proposal_id,withdrawnAt:withdrawal.recorded_at}:{})},snapshot:null,result:null};
}
