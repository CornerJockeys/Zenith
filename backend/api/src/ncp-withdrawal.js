import {readCorrectionReview} from "./competition-corrections.js";
import {readCompetitionEvent} from "./league-competition-events.js";
import {getSchedulingAccess,assignmentCoversScope} from "./franchise-access.js";
const fail=x=>{throw Error(x)};
const int=(x,min=1)=>Number.isSafeInteger(x)&&x>=min;
const now=()=>Math.floor(Date.now()/1000);
const reasonOf=i=>{if(i?.confirm!==true||typeof i.reason!=="string"||!i.reason.trim()||i.reason.trim().length>500)fail("invalid_ncp_withdrawal_confirmation");return i.reason.trim();};
const scope=a=>({leagueId:a.leagueId,targetKind:"match",targetId:a.matchId,actorTmidNumber:a.actorTmidNumber});
const proposal=(db,a)=>db.prepare("SELECT p.*,e.home_team_key,e.away_team_key,e.season_id,e.fixture_division AS division,CASE WHEN h.revision=p.hold_revision AND c.source_context=p.source_context THEN 1 ELSE 0 END AS current_context FROM ncp_withdrawal_proposals p JOIN league_competition_events e ON e.event_id=p.event_id LEFT JOIN current_competition_correction_holds h ON h.league_id=p.league_id AND h.target_kind='match' AND h.target_id=p.match_id LEFT JOIN competition_correction_context c ON c.league_id=p.league_id AND c.target_kind='match' AND c.target_id=p.match_id WHERE p.league_id=? AND p.match_id=? ORDER BY p.hold_revision DESC LIMIT 1").bind(a.leagueId,a.matchId).first();
export async function readNcpWithdrawalState(db,a){
 const p=await proposal(db,a);if(!p)return null;
 const votes=(await db.prepare("SELECT team_key AS teamKey,actor_tmid_number AS actorTmidNumber,response,recorded_at AS recordedAt FROM ncp_withdrawal_votes WHERE proposal_id=? AND league_id=? ORDER BY team_key").bind(p.proposal_id,a.leagueId).all()).results??[];
 const decision=await db.prepare("SELECT actor_tmid_number AS actorTmidNumber,reason,recorded_at AS recordedAt FROM ncp_withdrawal_decisions WHERE proposal_id=? AND league_id=?").bind(p.proposal_id,a.leagueId).first();
 const accepted=[p.home_team_key,p.away_team_key].every(t=>votes.some(v=>v.teamKey===t&&v.response==="accepted"))&&new Set(votes.map(v=>v.actorTmidNumber)).size===2;
 const status=decision?"withdrawn_unresolved":p.current_context!==1?"stale":votes.some(v=>v.response==="rejected")?"rejected":accepted?"ready_for_review":"awaiting_votes";
 return {proposalId:p.proposal_id,sourceId:p.source_id,eventId:p.event_id,holdRevision:p.hold_revision,reason:p.reason,recordedAt:p.recorded_at,status,votes,decision,canFinalize:status==="ready_for_review",automaticRescheduleAllowed:false};
}
export async function proposeNcpWithdrawal(db,bucket,a){
 const view=await readCorrectionReview(db,scope(a)),i=a.input,reason=reasonOf(i);
 if(!int(i.expectedHoldRevision)||!int(i.expectedGeneration,0)||typeof i.sourceContext!=="string")fail("invalid_ncp_withdrawal_confirmation");
 const old=await proposal(db,a);
 if(old?.hold_revision===i.expectedHoldRevision){if(old.actor_tmid_number===a.actorTmidNumber&&old.reason===reason&&old.expected_generation===i.expectedGeneration&&old.source_context===i.sourceContext)return readNcpWithdrawalState(db,a);fail("ncp_withdrawal_context_changed");}
 if(view.status!=="held"||view.revision!==i.expectedHoldRevision||view.generation!==i.expectedGeneration||view.sourceContext!==i.sourceContext)fail("ncp_withdrawal_context_changed");
 const ctx=JSON.parse(view.sourceContext);if(ctx[1]!==1)fail("ncp_withdrawal_source_unconfirmed");
 const event=await readCompetitionEvent(db,bucket,{leagueId:a.leagueId,eventId:ctx[2]});
 if(event.sourceKind!=="ncp"||event.matchId!==a.matchId||event.issues.some(x=>x!=="competition_correction_held"))fail("ncp_withdrawal_source_unconfirmed");
 try{await db.prepare("INSERT INTO ncp_withdrawal_proposals(proposal_id,league_id,match_id,event_id,source_id,hold_revision,expected_generation,source_context,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),a.leagueId,a.matchId,event.eventId,event.sourceId,view.revision,view.generation,view.sourceContext,a.actorTmidNumber,reason,now()).run();}
 catch(e){if(/ncp_withdrawal_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("ncp_withdrawal_context_changed");throw e;}
 return readNcpWithdrawalState(db,a);
}
export async function voteNcpWithdrawal(db,a){
 const i=a.input;
 if(i?.confirm!==true||!["accepted","rejected"].includes(i.response)||typeof i.proposalId!=="string"||typeof i.teamKey!=="string")fail("invalid_ncp_withdrawal_confirmation");
 const p=await proposal(db,a);if(!p||p.proposal_id!==i.proposalId||![p.home_team_key,p.away_team_key].includes(i.teamKey))fail("ncp_withdrawal_context_changed");
 const access=await getSchedulingAccess(db,a.leagueId,a.discordUserId);
 if(!access.actorTmidNumber||!access.franchiseAssignments.some(x=>assignmentCoversScope(x,i.teamKey,p.season_id,p.division)))fail("franchise_authority_required");
 const previous=await db.prepare("SELECT * FROM ncp_withdrawal_votes WHERE proposal_id=? AND team_key=?").bind(p.proposal_id,i.teamKey).first();
 if(previous){if(previous.actor_tmid_number===access.actorTmidNumber&&previous.response===i.response)return readNcpWithdrawalState(db,a);fail("ncp_withdrawal_vote_already_recorded");}
 try{await db.prepare("INSERT INTO ncp_withdrawal_votes(proposal_id,league_id,team_key,actor_tmid_number,response,recorded_at) VALUES(?,?,?,?,?,?)").bind(p.proposal_id,a.leagueId,i.teamKey,access.actorTmidNumber,i.response,now()).run();}
 catch(e){if(/ncp_withdrawal_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("ncp_withdrawal_context_changed");throw e;}
 return readNcpWithdrawalState(db,a);
}
export async function finalizeNcpWithdrawal(db,bucket,a){
 const view=await readCorrectionReview(db,scope(a)),i=a.input,reason=reasonOf(i);
 if(!int(i.expectedGeneration,0)||typeof i.proposalId!=="string"||i.attestUnresolved!==true)fail("invalid_ncp_withdrawal_confirmation");
 const state=await readNcpWithdrawalState(db,a),p=await proposal(db,a);
 if(!state||!p||p.proposal_id!==i.proposalId)fail("ncp_withdrawal_context_changed");
 if(state.decision){if(state.decision.actorTmidNumber===a.actorTmidNumber&&state.decision.reason===reason)return state;fail("ncp_withdrawal_finalized");}
 if(!state.canFinalize||view.status!=="held"||view.generation!==i.expectedGeneration||view.revision!==p.hold_revision||view.sourceContext!==p.source_context)fail("ncp_withdrawal_context_changed");
 const e=await readCompetitionEvent(db,bucket,{leagueId:a.leagueId,eventId:p.event_id});
 if(e.sourceKind!=="ncp"||e.sourceId!==p.source_id||e.issues.some(x=>x!=="competition_correction_held"))fail("ncp_withdrawal_source_unconfirmed");
 const home=state.votes.find(v=>v.teamKey===p.home_team_key),away=state.votes.find(v=>v.teamKey===p.away_team_key);
 try{await db.prepare("INSERT INTO ncp_withdrawal_decisions(proposal_id,league_id,match_id,event_id,source_id,hold_revision,expected_generation,home_actor,away_actor,actor_tmid_number,reason,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.proposal_id,a.leagueId,a.matchId,p.event_id,p.source_id,p.hold_revision,view.generation,home.actorTmidNumber,away.actorTmidNumber,a.actorTmidNumber,reason,now()).run();}
 catch(e){if(/ncp_withdrawal_context_changed|UNIQUE constraint failed/.test(String(e?.message??"")))fail("ncp_withdrawal_context_changed");throw e;}
 return readNcpWithdrawalState(db,a);
}
