// Manual JSON replay transport; the same backend parser/verifier is used by recorder submissions.
// R2 holds original evidence; Discord copies remain during verifier migration.
import { LEAGUE_GUILD_ID } from "./discord-platform.js";
import { authorizeReplaySubmission, createAuthorizedReplayReceipt } from "./match-submission-access.js";
import { processStructuredReplaySubmission, evaluateStoredMatchSubmissions } from "./match-submission-processing.js";

const DUMP_GUILD="1551670368463495249";
const DUMP_CHANNEL="1560895245846315039";
import { archiveRawMatchReceipt, MAX_REPLAY_BYTES } from "./replay-r2-archive.js";
const MAX_BYTES=MAX_REPLAY_BYTES;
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
  if(!env.RECORDINGS_BUCKET)return {type:4,data:{flags:64,content:"Private replay storage is not configured."}};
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
  let submissionId=null;
  try{
    const url=permittedUrl(attachment.url);
    if(!url)throw new Error("invalid_attachment_url");
    const file=await fetch(url,{redirect:"error"});
    if(!file.ok)throw new Error("attachment_fetch_failed");
    // Enforce the limit on actual bytes, not just Discord attachment metadata.
    const reader=file.body?.getReader();
    if(!reader)throw new Error("attachment_body_missing");
    const chunks=[];
    let length=0;
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        length+=value.byteLength;
        if(length>MAX_BYTES){await reader.cancel();throw new Error("attachment_too_large");}
        chunks.push(value);
      }
    }finally{reader.releaseLock();}
    if(length===0)throw new Error("attachment_empty");
    const buffer=new Uint8Array(length);
    let offset=0;
    for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.byteLength;}
    const bytes=buffer.buffer;
    const receipt=await createAuthorizedReplayReceipt(env.OPS_CONTROL_DB,{
      leagueId,matchId,discordUserId:actor,franchiseKey:teamKey,filename:String(attachment.filename),source:"manual",
      originalGuildId:DUMP_GUILD,originalChannelId:String(interaction.channel_id),
      originalMessageId:String(interaction.id),originalAttachmentId:String(attachment.id),
    });
    if(!receipt.ok)throw new Error("receipt_denied_"+receipt.reason);
    submissionId=receipt.submissionId;
    await archiveRawMatchReceipt(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,matchId,submissionId,bytes});
    // Preserve even malformed authorized evidence before parsing; do not log raw data.
    let exportData;
    try{exportData=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
    catch{throw new Error("invalid_replay_json");}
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
    await env.OPS_CONTROL_DB.prepare(`UPDATE match_replay_submissions
      SET dump_discord_guild_id=?,dump_discord_channel_id=?,dump_discord_message_id=?,dump_discord_attachment_id=?,status='archived',updated_at=?
      WHERE submission_id=?`).bind(DUMP_GUILD,DUMP_CHANNEL,String(archived.id),String(copy.id),Math.floor(Date.now()/1000),receipt.submissionId).run();
    const parsed=await processStructuredReplaySubmission(env.OPS_CONTROL_DB,{
      leagueId,matchId,submissionId:receipt.submissionId,exportData,bucket:env.RECORDINGS_BUCKET});
    let evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:false,bucket:env.RECORDINGS_BUCKET});
    // Don't create missing-evidence cases after just the first team's upload.
    // Once both teams have parsed archived evidence, save the verification case.
    if (evaluation.reconciliation?.creditedTeams?.length===2 && evaluation.verification) {
      evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:true,bucket:env.RECORDINGS_BUCKET});
    }
    await reply("Replay archived and parsed for **"+teamKey+"**. Submission: `"+receipt.submissionId+"`\nMaps: "+parsed.mapCount+"\nVerification: "+evaluation.status+(evaluation.reason?" ("+evaluation.reason+")":"")+". Official results are not published automatically.");
  }catch(error){
    // Parser errors may contain raw user data; keep routine logs and D1 bounded.
    console.error("Replay manual submission failed",submissionId??"no_receipt");
    if(submissionId){
      try{
        await env.OPS_CONTROL_DB.prepare(`UPDATE match_replay_submissions SET status='failed',
          error_code='intake_failed',updated_at=? WHERE league_id=? AND match_id=? AND submission_id=?
          AND status IN ('received','archived','parsing')`).bind(Math.floor(Date.now()/1000),leagueId,matchId,submissionId).run();
      }catch{console.error("Replay failure status update failed",submissionId);}
    }
    await reply("Replay submission could not be completed."+(submissionId?" Receipt: `"+submissionId+"`. Staff can review the retained evidence if archival succeeded.":" Please retry or contact staff."));
  }
}
