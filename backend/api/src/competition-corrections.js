import {readCompetitionEvent} from "./league-competition-events.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
const int=(x,min=0)=>Number.isSafeInteger(x)&&x>=min;
const fail=x=>{throw Error(x)};
const gen=async(db,l)=>Number((await db.prepare("SELECT COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0) AS n").bind(l).first())?.n??0);
const target=a=>[a.leagueId,a.targetKind,a.targetId];
async function authorize(db,a){
 if(!key(a.leagueId)||!key(a.targetId)||!["match","scrim"].includes(a.targetKind))fail("invalid_correction_scope");
 if(!int(a.actorTmidNumber,1)||!await db.prepare("SELECT 1 AS ok FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(a.leagueId,a.actorTmidNumber).first())fail("league_admin_required");
}
const context=(db,a)=>db.prepare("SELECT * FROM competition_correction_context WHERE league_id=? AND target_kind=? AND target_id=?").bind(...target(a)).first();
const latest=(db,a)=>db.prepare("SELECT * FROM current_competition_correction_reviews WHERE league_id=? AND target_kind=? AND target_id=?").bind(...target(a)).first();
export async function readCorrectionReview(db,a){
 await authorize(db,a);
 const before=await gen(db,a.leagueId),source=await context(db,a);
 if(!source)fail("correction_target_not_found");
 const current=await latest(db,a);
 const held=await db.prepare("SELECT 1 AS held FROM current_competition_correction_holds WHERE league_id=? AND target_kind=? AND target_id=?").bind(...target(a)).first();
 const replacement= a.targetKind==="match"?await db.prepare("SELECT replacement_id,revision,previous_source_id,recorded_at FROM current_match_result_replacements WHERE league_id=? AND match_id=?").bind(a.leagueId,a.targetId).first():null;
 const scrimReview=a.targetKind==="scrim"?await db.prepare("SELECT revision,review_kind,result_sha256,evidence_revision FROM current_scrim_review_successors WHERE league_id=? AND scrim_id=?").bind(a.leagueId,a.targetId).first():null;
 const history=(await db.prepare("SELECT * FROM competition_correction_reviews WHERE league_id=? AND target_kind=? AND target_id=? ORDER BY revision DESC LIMIT 101").bind(...target(a)).all()).results??[];
 const match=a.targetKind==="match";
 const ncp=match?await db.prepare("SELECT e.event_id,e.source_id,EXISTS(SELECT 1 FROM ncp_withdrawal_decisions d WHERE d.league_id=e.league_id AND d.match_id=e.match_id) AS withdrawn FROM league_competition_events e WHERE e.league_id=? AND e.match_id=? AND e.source_kind='ncp' AND e.scope_origin='at_source' LIMIT 1").bind(a.leagueId,a.targetId).first():null;
 const affected=match?await db.prepare("SELECT (SELECT count(*) FROM competition_usage_reviews u JOIN league_competition_events e ON e.event_id=u.event_id WHERE e.league_id=? AND e.match_id=?) AS usageReviews,(SELECT count(*) FROM replacement_usage_reviews u JOIN league_competition_events e ON e.event_id=u.event_id WHERE e.league_id=? AND e.match_id=?) AS replacementUsageReviews,(SELECT count(*) FROM competition_suspension_match_credits WHERE league_id=? AND match_id=?) AS suspensionCredits").bind(a.leagueId,a.targetId,a.leagueId,a.targetId,a.leagueId,a.targetId).first():await db.prepare("SELECT (SELECT count(*) FROM scrim_point_ledger WHERE league_id=? AND scrim_id=?) AS pointCredits,(SELECT count(*) FROM scrim_elo_applications WHERE league_id=? AND scrim_id=?) AS eloApplications").bind(a.leagueId,a.targetId,a.leagueId,a.targetId).first();
 if(before!==await gen(db,a.leagueId))fail("correction_context_changed");
 return {schema:"zenith.correction-review.v1",targetKind:a.targetKind,targetId:a.targetId,seasonId:source.season_id,generation:before,revision:current?.revision??0,sourceContext:source.source_context,status:held?"held":"not_held",activeReplacement:replacement,activeScrimReview:scrimReview,scrimReviewReplacementAvailable:!!held&&!match&&JSON.parse(source.source_context)[2]===null&&JSON.parse(source.source_context)[3]!==null,ncpWithdrawalAvailable:!!held&&!!ncp&&!ncp.withdrawn&&JSON.parse(source.source_context)[1]===1,ncpWithdrawn:!!ncp?.withdrawn,canReaffirm:!!held&&!ncp?.withdrawn&&current.source_context===source.source_context&&(!match||JSON.parse(source.source_context)[1]===1),history:history.slice(0,100),historyTruncated:history.length>100,affected,replacementAvailable:!!held&&match&&JSON.parse(source.source_context)[1]===1&&JSON.parse(source.source_context)[3]!==null,automaticEconomicChangeAllowed:false};
}
export async function recordCorrectionReview(db,bucket,a,{now=Math.floor(Date.now()/1000)}={}){
 await authorize(db,a);
 const i=a.input;
 if(i?.confirm!==true||!["hold","reaffirm"].includes(i.action)||!int(i.expectedRevision)||i.expectedRevision===Number.MAX_SAFE_INTEGER||!int(i.expectedGeneration)||typeof i.sourceContext!=="string"||i.sourceContext.length>4000||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500||!int(now,1)||(i.action==="reaffirm"&&i.attestOriginalStillValid!==true))fail("invalid_correction_confirmation");
 const reason=i.reason.trim(),revision=i.expectedRevision+1;
 const lookup=()=>db.prepare("SELECT * FROM competition_correction_reviews WHERE league_id=? AND target_kind=? AND target_id=? AND revision=?").bind(...target(a),revision).first();
 const exact=row=>{if(row.action!==i.action||row.actor_tmid_number!==a.actorTmidNumber||row.source_context!==i.sourceContext||row.expected_generation!==i.expectedGeneration||row.reason!==reason)fail("correction_context_changed");return row;};
 const prior=await lookup();if(prior)return exact(prior);
 const view=await readCorrectionReview(db,a);
 if(view.revision!==i.expectedRevision||view.generation!==i.expectedGeneration||view.sourceContext!==i.sourceContext||(i.action==="hold"?view.status==="held":!view.canReaffirm))fail("correction_context_changed");
 if(i.action==="reaffirm"&&a.targetKind==="match"){
  const eventId=JSON.parse(view.sourceContext)[2];
  const source=await readCompetitionEvent(db,bucket,{leagueId:a.leagueId,eventId});
  // Historical scope or other original issues still need a separate correction;
  // merely withdrawing a dispute cannot certify an incomplete source.
  if(source.matchId!==a.targetId||source.issues.some(x=>x!=="competition_correction_held"))fail("correction_original_source_unconfirmed");
 }
 // Scrim reaffirmation does not certify scoring/credit or bypass source locks.
 try{
 await db.prepare("INSERT INTO competition_correction_reviews(league_id,target_kind,target_id,revision,action,season_id,source_context,expected_generation,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(...target(a),revision,i.action,view.seasonId,i.sourceContext,i.expectedGeneration,a.actorTmidNumber,reason,now).run();
 }catch(e){const concurrent=await lookup();if(concurrent)return exact(concurrent);if(/correction_context_changed|ncp_withdrawal_finalized|UNIQUE constraint failed/.test(String(e?.message??"")))fail("correction_context_changed");throw e;}
 return exact(await lookup());
}
