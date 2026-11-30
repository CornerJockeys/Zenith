import {voteNcpWithdrawal} from "./ncp-withdrawal.js";
// Discord adapter only: no provider calls, no rule adoption or admin map lock.
import {getPlayerIdentityByDiscord} from "./player-identity.js";
import {readMatchPickBanForTeam,actMatchPickBanForTeam} from "./match-pick-ban-team.js";
import {readPlayerRoomAccess} from "./player-room-access.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x)&&x!=="."&&x!=="..";
const integer=(x,min)=>Number.isSafeInteger(x)&&x>=min;
const fail=x=>{throw Error(x)};
const safe=(x,n=120)=>String(x??"").replace(/[\r\n\u0000-\u001f\u007f]/g," ").replace(/[@<>`*_~|\\]/g,"").slice(0,n);
const identity=(db,a)=>getPlayerIdentityByDiscord(db,a.leagueId,a.discordUserId);
async function scope(db,a){
 if(!key(a.leagueId)||!key(a.matchId)||typeof a.discordUserId!=="string"||!/^\d{5,32}$/.test(a.discordUserId)||!["production","testing"].includes(a.environment))fail("invalid_discord_match_scope");
 const actor=await identity(db,a);
 if(actor?.membershipStatus!=="active")fail("active_player_required");
 const m=await db.prepare("SELECT season_id FROM matches WHERE league_id=? AND match_id=?").bind(a.leagueId,a.matchId).first();
 if(!m||a.environment==="testing"&&m.season_id!=="sandbox-weekend")fail("match_not_available");
 return actor.tmidNumber;
}
async function recheck(db,a,actor){if(await scope(db,a)!==actor)fail("discord_match_context_changed");}
export async function readDiscordPickBan(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const actor=await scope(db,a);
 const view=await readMatchPickBanForTeam(db,a,{now});
 await recheck(db,a,actor);
 return view;
}
export async function submitDiscordPickBan(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const i=a.input;
 // Request identity comes from the signed interaction, not a user option.
 if(typeof a.interactionId!=="string"||!/^\d{5,32}$/.test(a.interactionId)||i?.confirm!==true||
  !integer(i.expectedGeneration,0)||!integer(i.expectedScheduleVersion,1)||!integer(i.expectedRevision,0)||
  !["home","away"].includes(i.side)||!["pick","ban"].includes(i.action)||!key(i.mapKey))fail("invalid_discord_pick_ban_action");
 await scope(db,a);
 return actMatchPickBanForTeam(db,{leagueId:a.leagueId,matchId:a.matchId,discordUserId:a.discordUserId,input:{
  confirm:true,requestId:"discord-"+a.interactionId,expectedGeneration:i.expectedGeneration,
  expectedScheduleVersion:i.expectedScheduleVersion,expectedRevision:i.expectedRevision,side:i.side,action:i.action,mapKey:i.mapKey
 }},{now});
}
export async function readDiscordMatchRoom(db,a,{now=Math.floor(Date.now()/1000)}={}){
 const actor=await scope(db,a);
 const view=await readPlayerRoomAccess(db,{leagueId:a.leagueId,discordUserId:a.discordUserId,sessionKind:"match",sessionId:a.matchId},{now});
 await recheck(db,a,actor);
 return view;
}
export function formatDiscordPickBan(matchId,view,page=1){
 if(!integer(page,1)||page>4)fail("invalid_pick_ban_page");
 const lines=["**Pick/ban — "+safe(matchId)+"**","Schedule revision: "+safe(view.scheduleVersion)];
 if(!view.state)return lines.concat("No authorized team pick/ban session for this schedule.").join("\n");
 const s=view.state,t=s.nextTurn;
 lines.push("State: "+(view.stale?"Stale — do not act":safe(s.status)));
 lines.push("Generation: "+safe(view.generation)+" · Turn revision: "+safe(s.revision));
 lines.push("Picked: "+s.picked.length+" · Banned: "+s.banned.length+" · Remaining: "+s.remaining.length);
 if(t){
  lines.push("Next: "+safe(t.side)+" "+safe(t.action)+" · Deadline: <t:"+t.deadline+":F>");
  lines.push(view.canAct&&!view.stale&&s.status==="awaiting_turn"?"You may act for this turn. Use /match pick-ban-act with the displayed revisions and explicit confirmation.":"You cannot act for this turn now.");
 }
 if(view.mapLock?.status==="locked"&&view.officialMapAssignment===true)lines.push("Official map selection locked.");
 else lines.push(s.status==="complete"?"Selection complete; official map lock not confirmed.":"Official map selection not confirmed.");
 // One eight-row page from the selected collection, with no hidden skipped
 // entries. Picked order is preserved and final appended map appears last.
 const rows=s.status==="complete"?s.picked:s.remaining;
 const pages=Math.max(1,Math.ceil(rows.length/8));
 if(page>pages)fail("invalid_pick_ban_page");
 lines.push((s.status==="complete"?"Selected maps in order":"Available map keys")+" — page "+page+"/"+pages);
 for(const m of rows.slice((page-1)*8,page*8))lines.push("• "+safe(m.key));
 if(!rows.length)lines.push("None");
 if(pages>1)lines.push("Use /match pick-ban with page to view other maps.");
 lines.push("No room admission or provider action is authorized by this view.");
 const body=lines.join("\n");if(body.length>1900)fail("pick_ban_display_limit");return body;
}
const roomLabels={
 session_not_open:"Session is not open",
 match_lineup_or_policy_unconfirmed:"Lineup or policy is not confirmed",
 match_join_window_and_active_map_uncommissioned:"Join window and active-map enforcement not commissioned",
 personal_access_restricted:"Personal access restriction or clearance unknown",
 room_readiness_unconfirmed:"Room readiness not confirmed",
 season_not_active:"Season is not active",
 native_access_uncommissioned:"Native admission not commissioned"
};
export function formatDiscordMatchRoom(view){
 const lines=["**Personal room readiness — "+safe(view.sessionId)+"**","Schedule revision: "+safe(view.scopeToken),"Room assignment revision: "+safe(view.assignmentRevision??"unknown")];
 if(Array.isArray(view.mapIndices))lines.push("Recorded lineup map indices (0-based): "+view.mapIndices.filter(x=>integer(x,0)).slice(0,32).join(", "));
 lines.push("Join authorization: not granted");
 for(const issue of view.issues??[])lines.push("• "+(roomLabels[issue]??"Additional readiness requirement not confirmed"));
 lines.push("This is a read-only readiness check, not a room link, password or permission to enter.");
 return lines.join("\n").slice(0,1900);
}
export function discordMatchControlError(error){
 const code=error?.message;
 if(["active_player_required","franchise_authority_required","room_participant_required","match_not_available","pick_ban_match_not_found"].includes(code))return "This match control is unavailable to your current identity or session scope.";
 if(["pick_ban_team_context_changed","pick_ban_draft_conflict","pick_ban_draft_not_open","invalid_pick_ban_history","discord_match_context_changed","player_room_context_changed"].includes(code))return "The match, turn or authorization changed. Refresh the current status before trying again.";
 if(["ncp_withdrawal_context_changed","ncp_withdrawal_vote_already_recorded","ncp_withdrawal_finalized"].includes(code))return "Withdrawal proposal or vote has changed; refresh /match status. Existing votes cannot be replaced.";
 if(code==="invalid_ncp_withdrawal_confirmation")return "Provide the exact proposal ID, franchise, decision and explicit confirmation.";
 if(code==="invalid_pick_ban_page")return "That map page is unavailable; start at page 1.";
 if(["invalid_discord_pick_ban_action","invalid_pick_ban_team_action","invalid_discord_match_scope"].includes(code))return "Provide the exact displayed revisions, side, action, map key and confirmation.";
 return "Match control not confirmed. Refresh status before retrying; no provider action was requested.";
}

export async function submitDiscordNcpWithdrawalVote(db,a){
 const i=a.input;
 if(i?.confirm!==true||!key(i.proposalId)||!key(i.teamKey)||!["accepted","rejected"].includes(i.response))fail("invalid_ncp_withdrawal_confirmation");
 await scope(db,a);
 // Domain service and immutable SQL guard enforce proposal context,
 // current team authority, distinct actors and no finalization here.
 return voteNcpWithdrawal(db,{leagueId:a.leagueId,matchId:a.matchId,discordUserId:a.discordUserId,input:{
  confirm:true,proposalId:i.proposalId,teamKey:i.teamKey,response:i.response
 }});
}
export function formatDiscordNcpWithdrawal(state){
 if(!state)return "No recorded NCP withdrawal proposal.";
 const lines=["NCP withdrawal: "+safe(state.status),"Proposal ID: "+safe(state.proposalId)];
 for(const vote of (state.votes??[]).slice(0,2))lines.push(safe(vote.teamKey)+" — "+safe(vote.response));
 if(state.status==="awaiting_votes")lines.push("Authorized franchise leaders may use /match ncp-withdraw-vote with explicit confirmation.");
 if(state.status==="ready_for_review")lines.push("Both franchises agreed; administrative review is still required.");
 if(state.status==="withdrawn_unresolved")lines.push("Withdrawal recorded; match disposition unresolved. No automatic reschedule or historical accounting reversal.");
 return lines.join("\n");
}
