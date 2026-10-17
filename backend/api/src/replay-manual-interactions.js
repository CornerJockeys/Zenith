// Manual JSON replay transport; the same backend parser/verifier is used by recorder submissions.
// Discord is evidence storage. No replay bytes are persisted in D1.
import { LEAGUE_GUILD_ID } from "./discord-platform.js";
import { authorizeReplaySubmission, createAuthorizedReplayReceipt } from "./match-submission-access.js";
import { processStructuredReplaySubmission, evaluateStoredMatchSubmissions } from "./match-submission-processing.js";

const DUMP_GUILD="1551670368463495249";
const DUMP_CHANNEL="1560895245846315039";
const MAX_BYTES=5*1024*1024;
const option=(options,name)=>options?.find(o=>o.name===name)?.value;
const validKey=value=>/^[A-Za-z0-9._:-]{1,120}$/.test(String(value??""));
const permittedUrl=value=>{
  try {const u=new URL(value);return u.protocol==="https:"&&["cdn.discordapp.com","media.discordapp.net"].includes(u.hostname)?u.toString():null;}catch{return null;}
};
async function discordPost(token,url,init) {
  for(let attempt=0;attempt<3;attempt++){
    const response=await fetch(url,{...init,headers:{Authorization:"Bot "+token,...(init.headers??{})}});
    if(response.status!==429)return response;
    const retry=Number(response.headers.get("retry-after")??0);
    await new Promise(resolve=>setTimeout(resolve,Math.min(4000,Math.max(300,Math.ceil(retry*1000)))));
  }
  throw new Error("discord_rate_limited");
}
export async function handleReplaySubmit(interaction,env,leagueId,ctx){
  if(String(interaction.guild_id??"")!==LEAGUE_GUILD_ID||LEAGUE_GUILD_ID!==DUMP_GUILD)
    return {type:4,data:{flags:64,content:"Submit replays in Zenith's league server."}};
  if(!ctx?.waitUntil)return {type:4,data:{flags:64,content:"Replay submissions are temporarily unavailable."}};
  const sub=interaction.data?.options?.find(o=>o.type===1);
  if(sub?.name!=="submit")return {type:4,data:{flags:64,content:"Unsupported replay action."}};
  const matchId=String(option(sub.options,"match")??"");
  const teamKey=String(option(sub.options,"team")??"");
  const attachmentId=String(option(sub.options,"file")??"");
  const attachment=interaction.data?.resolved?.attachments?.[attachmentId];
  if(!validKey(matchId)||!validKey(teamKey)||!attachment||!String(attachment.filename??"").toLowerCase().endsWith(".json")||Number(attachment.size)>MAX_BYTES)
    return {type:4,data:{flags:64,content:"Provide a valid match, franchise and JSON file (maximum 5 MiB)."}};
  const actor=interaction.member?.user?.id??interaction.user?.id;
  if(!actor)return {type:4,data:{flags:64,content:"Discord identity unavailable."}};
  const db=env.OPS_CONTROL_DB;
  const access=await authorizeReplaySubmission(db,{leagueId,matchId,discordUserId:String(actor),franchiseKey:teamKey});
  if(!access.ok)return {type:4,data:{flags:64,content:"Submission denied: "+access.reason}};
  const token=String(env.DISCORD_BOT_TOKEN??"");
  if(!token)return {type:4,data:{flags:64,content:"Discord evidence archival is not configured."}};
  ctx.waitUntil(process(interaction,env,leagueId,{matchId,teamKey,attachment,actor:String(actor),token}).catch(e=>console.error("Replay intake background failure",e)));
  return {type:5,data:{flags:64}};
}
async function process(interaction,env,leagueId,{matchId,teamKey,attachment,actor,token}){
  const replyUrl="https://discord.com/api/v10/webhooks/"+interaction.application_id+"/"+interaction.token+"/messages/@original";
  async function reply(message){
    const r=await fetch(replyUrl,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({content:String(message).slice(0,1900),allowed_mentions:{parse:[]}})});
    if(!r.ok)console.error("Replay interaction update failed",r.status);
  }
  try{
    const url=permittedUrl(attachment.url);
    if(!url)throw new Error("invalid_attachment_url");
    const file=await fetch(url);
    if(!file.ok)throw new Error("attachment_fetch_failed");
    const bytes=await file.arrayBuffer();
    if(bytes.byteLength>MAX_BYTES)throw new Error("attachment_too_large");
    const exportData=JSON.parse(new TextDecoder().decode(bytes));
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
    const contentSha256=Array.from(hash,v=>v.toString(16).padStart(2,"0")).join("");
    // Parse locally first to reject malformed data before writing evidence or D1.
    const {parseMatchExport}=await import("./match-export-parser.js");
    parseMatchExport(exportData);
    const form=new FormData();
    form.append("payload_json",JSON.stringify({content:"Replay evidence | match: "+matchId+" | team: "+teamKey+" | source: <@"+actor+">",allowed_mentions:{parse:[]}}));
    form.append("files[0]",new Blob([bytes],{type:"application/json"}),String(attachment.filename));
    const posted=await discordPost(token,"https://discord.com/api/v10/channels/"+DUMP_CHANNEL+"/messages",{method:"POST",body:form});
    if(!posted.ok)throw new Error("replay_dump_post_failed_"+posted.status);
    const archived=await posted.json();
    const copy=archived.attachments?.[0];
    if(!copy?.id)throw new Error("archive_attachment_missing");
    const receipt=await createAuthorizedReplayReceipt(env.OPS_CONTROL_DB,{
      leagueId,matchId,discordUserId:actor,franchiseKey:teamKey,filename:String(attachment.filename),source:"manual",
      originalGuildId:DUMP_GUILD,originalChannelId:String(interaction.channel_id),
      originalMessageId:String(interaction.id),originalAttachmentId:String(attachment.id),
    });
    if(!receipt.ok)throw new Error("receipt_denied_"+receipt.reason);
    await env.OPS_CONTROL_DB.prepare(`UPDATE match_replay_submissions
      SET dump_discord_guild_id=?,dump_discord_channel_id=?,dump_discord_message_id=?,dump_discord_attachment_id=?,content_sha256=?,status='archived',updated_at=?
      WHERE submission_id=?`).bind(DUMP_GUILD,DUMP_CHANNEL,String(archived.id),String(copy.id),contentSha256,Math.floor(Date.now()/1000),receipt.submissionId).run();
    const parsed=await processStructuredReplaySubmission(env.OPS_CONTROL_DB,{
      leagueId,matchId,submissionId:receipt.submissionId,exportData});
    let evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:false});
    // Don't create missing-evidence cases after just the first team's upload.
    // Once both teams have parsed archived evidence, save the verification case.
    if (evaluation.reconciliation?.creditedTeams?.length===2 && evaluation.verification) {
      evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:true});
    }
    await reply("Replay archived and parsed for **"+teamKey+"**. Submission: `"+receipt.submissionId+"`\nMaps: "+parsed.mapCount+"\nVerification: "+evaluation.status+(evaluation.reason?" ("+evaluation.reason+")":"")+". Official results are not published automatically.");
  }catch(error){
    console.error("Replay manual submission failed",error);
    await reply("Replay submission failed: "+String(error?.message??"unknown_error").slice(0,230)+". Staff can inspect the replay dump if evidence was already posted.");
  }
}
