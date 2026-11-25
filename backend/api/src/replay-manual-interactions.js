// Manual JSON replay transport; the same backend parser/verifier is used by recorder submissions.
// R2 holds original evidence; existing Discord-backed receipts remain readable.
import { LEAGUE_GUILD_ID } from "./discord-platform.js";
import { authorizeReplaySubmission, createAuthorizedReplayReceipt } from "./match-submission-access.js";
import { processStructuredReplaySubmission, evaluateStoredMatchSubmissions } from "./match-submission-processing.js";

const DUMP_GUILD="1551670368463495249";
import { archiveRawMatchReceipt, MAX_REPLAY_BYTES } from "./replay-r2-archive.js";
const MAX_BYTES=MAX_REPLAY_BYTES;
const option=(options,name)=>options?.find(o=>o.name===name)?.value;
const validKey=value=>/^[A-Za-z0-9._:-]{1,120}$/.test(String(value??""));
const permittedUrl=value=>{
  try {const u=new URL(value);return u.protocol==="https:"&&["cdn.discordapp.com","media.discordapp.net"].includes(u.hostname)?u.toString():null;}catch{return null;}
};
export async function handleReplaySubmit(interaction,env,leagueId,ctx){
  const receivedAt=Math.floor(Date.now()/1000);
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
  ctx.waitUntil(process(interaction,env,leagueId,{matchId,teamKey,attachment,actor:String(actor),receivedAt}).catch(e=>console.error("Replay intake background failure",e)));
  return {type:5,data:{flags:64}};
}
async function process(interaction,env,leagueId,{matchId,teamKey,attachment,actor,receivedAt}){
  const replyUrl="https://discord.com/api/v10/webhooks/"+interaction.application_id+"/"+interaction.token+"/messages/@original";
  async function reply(message){
    const r=await fetch(replyUrl,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({content:String(message).slice(0,1900),allowed_mentions:{parse:[]}})});
    if(!r.ok)console.error("Replay interaction update failed",r.status);
  }
  let submissionId=null,rawArchived=false;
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
      leagueId,matchId,discordUserId:actor,franchiseKey:teamKey,filename:String(attachment.filename),source:"manual",receivedAt,
      originalGuildId:DUMP_GUILD,originalChannelId:String(interaction.channel_id),
      originalMessageId:String(interaction.id),originalAttachmentId:String(attachment.id),
    });
    if(!receipt.ok)throw new Error("receipt_denied_"+receipt.reason);
    submissionId=receipt.submissionId;
    await archiveRawMatchReceipt(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,matchId,submissionId,bytes});
    rawArchived=true;
    // A durable receipt and raw object exist now; retries can safely resume.
    // Preserve even malformed authorized evidence before parsing; do not log raw data.
    let exportData;
    try{exportData=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
    catch{throw new Error("invalid_replay_json");}
    // Discord is no longer an authoritative storage dependency. Do not duplicate
    // external attachment posts on retries; R2 contains the original bytes.
    const parsed=await processStructuredReplaySubmission(env.OPS_CONTROL_DB,{
      leagueId,matchId,submissionId:receipt.submissionId,exportData,bucket:env.RECORDINGS_BUCKET});
    let evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:false,bucket:env.RECORDINGS_BUCKET});
    // Don't create missing-evidence cases after just the first team's upload.
    // Once both teams have parsed archived evidence, save the verification case.
    if (evaluation.reconciliation?.creditedTeams?.length===2 && evaluation.verification) {
      evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:true,bucket:env.RECORDINGS_BUCKET});
    }
    await env.OPS_CONTROL_DB.prepare(`UPDATE match_replay_submissions SET recovery_due_at=NULL WHERE league_id=? AND submission_id=? AND recovery_lease IS NULL AND recovery_due_at IS NOT NULL`).bind(leagueId,submissionId).run();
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
    await reply(rawArchived?"Recording safely archived; processing needs review. Receipt: `"+submissionId+"`.": "Replay upload not confirmed. Keep your local file and retry or contact staff."+(submissionId?" Receipt: `"+submissionId+"`.":""));
  }
}
