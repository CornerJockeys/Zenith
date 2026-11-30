import {formatDiscordNcpWithdrawal} from "./discord-match-controls.js";
// Discord presentation only; authoritative list, permissions and match-day
// outcomes are shared domain reads. Never expose raw receipts or staff reasons.
import {discoverPlayerSessions} from "./session-discovery.js";
import {getPlayerIdentityByDiscord} from "./player-identity.js";
const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x)&&x!=="."&&x!=="..";
const safe=(x,n=80)=>String(x??"").replace(/[\r\n\u0000-\u001f\u007f]/g," ").replace(/[@<>`*_~|\\]/g,"").slice(0,n);
const stamp=x=>Number.isSafeInteger(x)&&x>0?"<t:"+x+":F>":null;
const words=x=>safe(String(x??"unknown").replace(/_/g," "));
const stateLabels={missing:"No credited receipt",received_archive_unconfirmed:"Received; archive unconfirmed",archived_pending_processing:"Archived; awaiting processing",parsed_pending_verification:"Parsed; awaiting verification",needs_review:"Needs review"};
export async function readDiscordRelevantMatches(db,{leagueId,discordUserId,environment="production",cursor=null},{now=Math.floor(Date.now()/1000)}={}){
 const actor=await getPlayerIdentityByDiscord(db,leagueId,discordUserId);
 if(actor?.membershipStatus!=="active")throw Error("active_player_required");
 return discoverPlayerSessions(db,{leagueId,discordUserId,tmidNumber:actor.tmidNumber,environment},{now,cursor,kindFilter:"matches"});
}
export function formatDiscordRelevantMatches(page){
 const lines=["**Your relevant matches**","Scheduled or played in the active season (previous 24 hours through next 7 days)."];
 for(const m of page.sessions){
  if(m.sessionType!=="matches"||!key(m.sessionId))throw Error("invalid_match_discovery");
  lines.push("• "+safe(m.homeTeam?.name,36)+" vs "+safe(m.awayTeam?.name,36)+" · "+safe(m.division,18)+" · "+words(m.status)+"\n  ID: "+m.sessionId+" · "+(stamp(m.scheduledStartAt)??"Time unknown"));
 }
 if(!page.sessions.length)lines.push("No relevant matches in this window. /schedule shows the league schedule.");
 // Discord message content limit is 2000. Put continuation first, then fit
 // whole rows; don't offer a cursor that skips hidden matches.
 const continuation=page.hasMore?"\nMore matches: copy the continuation below into /match upcoming cursor.\n`"+page.nextCursor+"`":"";
 const header=lines.slice(0,2).join("\n");
 let body=header+continuation;
 // Caller uses a bounded page. When long IDs/names exceed text capacity,
 // send the full set of exact IDs instead of dropping rows.
 const detailed=lines.join("\n")+continuation;
 if(detailed.length<=1900)return detailed;
 const compact=header+"\n"+page.sessions.map(m=>"• "+m.sessionId).join("\n")+continuation;
 if(compact.length<=1900)return compact;
 throw Error("discovery_display_limit");
}
export function formatDiscordMatchStatus(v){
 const lines=["**Match "+safe(v.matchId,120)+"**","Status: **"+words(v.state)+"**","Schedule revision: "+safe(v.scheduleVersion)];
 const deadline=stamp(v.deadlineAt);if(deadline)lines.push("Check-in deadline: "+deadline);
 lines.push("Confirmations: "+((v.confirmations??[]).map(x=>safe(x.teamKey,40)+" "+words(x.response)).join(", ")||"None"));
 const s=v.submissionStatus;
 if(s){
  lines.push("**Evidence**");
  for(const t of (s.teams??[]).slice(0,2))lines.push(safe(t.teamKey,40)+": "+(stateLabels[t.state]??"Unknown"));
  lines.push("Team receipt states do not establish independent quorum.");
  const due=stamp(s.submissionDeadlineAt);if(due)lines.push("Submission deadline: "+due+" ("+words(s.deadlineState)+")");
  if(s.priorOrUnscopedReceipts>0)lines.push("Prior/unscoped receipts retained for review.");
 }
 const n=v.ncp;
 if(n){lines.push("NCP: "+safe(n.penalizedTeamKey,40)+" — "+words(n.status)+(n.scheduleVersion!==v.scheduleVersion?" (prior schedule)":""));lines.push("Case ID: "+safe(n.caseId,120));}
 const r=v.officialResult;
 if(!r)lines.push("Official result: not confirmed/published");
 else if(r.status==="resolved"){
  const outcome=r.matchOutcome==="home"?safe(v.homeTeamKey,40):r.matchOutcome==="away"?safe(v.awayTeamKey,40):r.matchOutcome==="draw"?"Draw":"Unknown";
  lines.push("Official result: "+(r.sourceKind==="ncp"?"NCP":"Published")+" · revision "+safe(r.resultRevision)+" · "+outcome);
  if(r.adjudicated)lines.push("Administratively adjudicated");
 }else lines.push("Official result: "+words(r.status)+" — no confirmed current outcome");
 if(v.ncpWithdrawal)lines.push(formatDiscordNcpWithdrawal(v.ncpWithdrawal));
 return lines.join("\n").slice(0,1900);
}
