import {DISCORD_APPLICATION_ID,LEAGUE_GUILD_ID} from "./discord-platform.js";
import {availabilityDiscordEnabled,currentAvailabilityNotice,proposalButtons} from "./scheduling/availability-notices.js";
import {getSchedulingAccess,canActForFranchise} from "./franchise-access.js";
import {getPlayerIdentityByDiscord} from "./player-identity.js";
import {createScheduleProposal,respondToScheduleProposal} from "./match-scheduling.js";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const snow=/^[1-9]\d{9,24}$/;
const privateResponse=(content,components=[])=>({content,components,allowed_mentions:{parse:[]}});
const denied=()=>privateResponse("Only a current GM or the captain for this fixture's competition tier may act.");
const stale=()=>privateResponse("That scheduling offer is no longer current. Refresh Zenith Activity → Matches or use the latest notification.");
const post=body=>new Request("https://zenith.invalid/internal/schedule",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
export function isSchedulingComponent(id){return typeof id==="string"&&id.startsWith("zenith-av-");}

// Invoked only after the real Discord interaction signature has been checked.
export async function executeSchedulingComponent(interaction,env,db,leagueId,now=Math.floor(Date.now()/1000)){
 if(!availabilityDiscordEnabled(env)||!db||interaction?.application_id!==DISCORD_APPLICATION_ID||
    interaction.guild_id!==LEAGUE_GUILD_ID||interaction.type!==3)return denied();
 const user=interaction.member?.user;
 if(!snow.test(user?.id??"")||user.bot===true)return denied();
 const parts=String(interaction.data?.custom_id??"").split(":");
 if(parts.length!==2||!uuid.test(parts[1]))return stale();
 const [kind,id]=parts;
 const actor=await getPlayerIdentityByDiscord(db,leagueId,user.id);
 if(actor?.membershipStatus!=="active")return denied();
 const access=await getSchedulingAccess(db,leagueId,user.id);
 const teamFor=match=>{
  const teams=[match.home_team_key,match.away_team_key].filter(t=>canActForFranchise(access,t,match));
  return teams.length===1?teams[0]:null;
 };
 if(kind==="zenith-av-slot"){
  const values=interaction.data?.values;
  if(interaction.data?.component_type!==3||!Array.isArray(values)||values.length!==1||typeof values[0]!=="string"||!/^\d{1,12}$/.test(values[0]))return stale();
  const proposedStartAt=Number(values[0]);
  const row=await db.prepare("SELECT payload_json FROM schedule_notification_outbox WHERE league_id=? AND kind='availability' AND json_extract(payload_json,'$.actionId')=? AND state='sent'").bind(leagueId,id).first();
  if(!row)return stale();
  const payload=JSON.parse(row.payload_json);
  if(payload.intent!=="overlap")return stale();
  const current=await currentAvailabilityNotice(db,leagueId,payload,now);
  if(!current||!current.state.overlap.starts.includes(proposedStartAt))return stale();
  const teamKey=teamFor(current.match);
  if(!teamKey)return denied();
  const availability={calendarRevision:payload.calendarRevision,scheduleVersion:payload.scheduleVersion,homeRevision:payload.homeRevision,awayRevision:payload.awayRevision};
  const response=await createScheduleProposal(post({proposedStartAt,proposerTeamKey:teamKey,availability}),env,db,leagueId,user.id,payload.matchId);
  const result=await response.json();
  let proposalId=result.proposal?.proposalId;
  // Both sides may select the same slot concurrently. Reuse only an exact
  // current linked proposal; never create a parallel acknowledgement stream.
  if(!response.ok&&result.error==="schedule_proposal_stale"){
   const existing=await db.prepare(`SELECT proposal_id FROM match_schedule_proposals WHERE league_id=? AND match_id=? AND status='open' AND proposed_start_at=? AND base_schedule_version=? AND availability_calendar_revision=? AND availability_home_revision=? AND availability_away_revision=?`)
    .bind(leagueId,payload.matchId,proposedStartAt,payload.scheduleVersion,payload.calendarRevision,payload.homeRevision,payload.awayRevision).first();
   proposalId=existing?.proposal_id;
  }
  if(!uuid.test(proposalId??""))return stale();
  return privateResponse("Time proposed: <t:"+proposedStartAt+":F>. Both teams must explicitly accept this proposal.",proposalButtons(proposalId));
 }
 if(!["zenith-av-accept","zenith-av-reject"].includes(kind)||interaction.data?.component_type!==2)return stale();
 const proposal=await db.prepare(`SELECT p.*,m.home_team_key,m.away_team_key,m.season_id,m.division FROM match_schedule_proposals p JOIN matches m ON m.league_id=p.league_id AND m.match_id=p.match_id WHERE p.league_id=? AND p.proposal_id=?`).bind(leagueId,id).first();
 if(!proposal||proposal.availability_calendar_revision==null||proposal.status!=="open")return stale();
 const teamKey=teamFor(proposal);
 if(!teamKey)return denied();
 const response=await respondToScheduleProposal(post({teamKey,response:kind==="zenith-av-accept"?"accepted":"rejected"}),env,db,leagueId,user.id,id);
 if(!response.ok)return stale();
 const body=await response.json();
 if(body.committed)return privateResponse("Match scheduled for <t:"+Number(body.match.scheduledStartAt)+":F>. Both teams agreed.");
 return privateResponse(kind==="zenith-av-reject"?"Proposal rejected. No match has been scheduled.":"Your team's acceptance is recorded. An official time requires two currently authorized representatives.");
}

export function handleSchedulingComponent(interaction,env,db,leagueId,ctx,fetcher=fetch){
 const token=interaction?.token;
 if(!availabilityDiscordEnabled(env)||interaction?.application_id!==DISCORD_APPLICATION_ID||interaction?.guild_id!==LEAGUE_GUILD_ID||
    typeof token!=="string"||!/^[A-Za-z0-9._-]{1,512}$/.test(token)||!ctx?.waitUntil)
  return Response.json({type:4,data:{flags:64,...privateResponse("Scheduling controls are unavailable.")}});
 ctx.waitUntil((async()=>{
  let data;try{data=await executeSchedulingComponent(interaction,env,db,leagueId);}catch{data=privateResponse("Scheduling could not be confirmed. Check Zenith Activity before retrying.");}
  try{await fetcher("https://discord.com/api/v10/webhooks/"+DISCORD_APPLICATION_ID+"/"+token+"/messages/@original",{method:"PATCH",headers:{"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(8000),body:JSON.stringify(data)});}catch{}
 })());
 return Response.json({type:5,data:{flags:64}});
}
