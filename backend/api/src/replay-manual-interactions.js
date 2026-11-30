// Manual JSON replay transport; the same backend parser/verifier is used by recorder submissions.
// R2 holds original evidence; existing Discord-backed receipts remain readable.
import { LEAGUE_GUILD_ID } from "./discord-platform.js";
import { authorizeReplaySubmission, createAuthorizedReplayReceipt, UNCREDITED_CLAIM } from "./match-submission-access.js";
import { processStructuredReplaySubmission, evaluateStoredMatchSubmissions } from "./match-submission-processing.js";

import {readOwnedReceiptStatus} from "./owned-receipt-status.js";
import { MAX_REPLAY_BYTES } from "./replay-r2-archive.js";
import { archiveAuditedMatchReceipt } from "./match-submission-audit.js";
const MAX_BYTES=MAX_REPLAY_BYTES;
const option=(options,name)=>options?.find(o=>o.name===name)?.value;
const validKey=value=>typeof value==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(value)&&value!=="."&&value!=="..";
const validClaim=value=>value===UNCREDITED_CLAIM||validKey(value);
const privateReply=content=>({type:4,data:{flags:64,content,allowed_mentions:{parse:[]}}});
const permittedUrl=value=>{
  try {const u=new URL(value);return u.protocol==="https:"&&["cdn.discordapp.com","media.discordapp.net"].includes(u.hostname)?u.toString():null;}catch{return null;}
};
export async function handleReplaySubmit(interaction,env,leagueId,ctx){
  const receivedAt=Math.floor(Date.now()/1000);
  if(!LEAGUE_GUILD_ID||String(interaction.guild_id??"")!==LEAGUE_GUILD_ID)
    return {type:4,data:{flags:64,content:"Submit replays in Zenith's league server."}};
  const sub=interaction.data?.options?.find(o=>o.type===1);
  if(sub?.name==="status")return handleReplayStatus(interaction,env,leagueId,sub);
  if(!ctx?.waitUntil)return privateReply("Replay submissions are temporarily unavailable.");
  if(sub?.name!=="submit")return {type:4,data:{flags:64,content:"Unsupported replay action."}};
  const matchId=String(option(sub.options,"match")??"");
  const teamKey=String(option(sub.options,"team")??"");
  const attachmentId=String(option(sub.options,"file")??"");
  const attachment=interaction.data?.resolved?.attachments?.[attachmentId];
  if(!validKey(matchId)||!validClaim(teamKey)||!attachment||String(attachment.id??"")!==attachmentId||!String(attachment.filename??"").toLowerCase().endsWith(".json")||String(attachment.filename??"").length>255||!Number.isSafeInteger(attachment.size)||attachment.size<1||attachment.size>MAX_BYTES)
    return {type:4,data:{flags:64,content:"Provide a valid match, franchise (or @uncredited) and JSON file (maximum 5 MiB)."}};
  const actor=interaction.member?.user?.id??interaction.user?.id;
  if(!actor)return {type:4,data:{flags:64,content:"Discord identity unavailable."}};
  const db=env.OPS_CONTROL_DB;
  const access=await authorizeReplaySubmission(db,{leagueId,matchId,discordUserId:String(actor),franchiseKey:teamKey});
  if(!access.ok)return privateReply("Submission denied: "+access.reason);
  if(env.ZENITH_COMPETITION_ENVIRONMENT==="testing"&&access.seasonId!=="sandbox-weekend")return privateReply("Match unavailable in this environment.");
  if(!env.RECORDINGS_BUCKET)return {type:4,data:{flags:64,content:"Private replay storage is not configured."}};
  ctx.waitUntil(process(interaction,env,leagueId,{matchId,teamKey,attachment,actor:String(actor),receivedAt}).catch(()=>console.error("Replay intake background failure")));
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
    const file=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(20000)});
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
    const current=await authorizeReplaySubmission(env.OPS_CONTROL_DB,{leagueId,matchId,discordUserId:actor,franchiseKey:teamKey});
    if(!current.ok||env.ZENITH_COMPETITION_ENVIRONMENT==="testing"&&current.seasonId!=="sandbox-weekend")throw Error("submission_scope_changed");
    const receipt=await createAuthorizedReplayReceipt(env.OPS_CONTROL_DB,{
      leagueId,matchId,discordUserId:actor,franchiseKey:teamKey,filename:String(attachment.filename),source:"manual",receivedAt,
      originalGuildId:String(interaction.guild_id),originalChannelId:String(interaction.channel_id),
      originalMessageId:String(interaction.id),originalAttachmentId:String(attachment.id),
    });
    if(!receipt.ok)throw new Error("receipt_denied_"+receipt.reason);
    submissionId=receipt.submissionId;
    const archived=await archiveAuditedMatchReceipt(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,matchId,submissionId,bytes});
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
    // Waiting quorum is persisted without opening an inbox item solely for missing evidence.
    if (evaluation.verification) {
      evaluation=await evaluateStoredMatchSubmissions(env.OPS_CONTROL_DB,{leagueId,matchId,persist:true,bucket:env.RECORDINGS_BUCKET});
    }
    await env.OPS_CONTROL_DB.prepare(`UPDATE match_replay_submissions SET recovery_due_at=NULL WHERE league_id=? AND submission_id=? AND recovery_lease IS NULL AND recovery_due_at IS NOT NULL`).bind(leagueId,submissionId).run();
    await reply("Original replay archived and parsed. Receipt: `"+receipt.submissionId+"`\nClaim: "+teamKey+"\nRecorded credit: "+(receipt.creditedFranchiseKey??"Uncredited")+"\nSHA-256: "+archived.sha256+"\nBytes: "+archived.byteLength+" · Maps: "+parsed.mapCount+"\nVerification evaluation: "+evaluation.status+". Archive and evaluation do not confirm official publication. Use /replay status to follow your receipt; keep the original file.");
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

async function handleReplayStatus(interaction,env,leagueId,sub){
 const matchId=option(sub.options,"match"),receiptId=option(sub.options,"receipt");
 const actor=String(interaction.member?.user?.id??interaction.user?.id??"");
 if(!validKey(matchId)||!validKey(receiptId)||!/^\d{5,32}$/.test(actor)||!env?.OPS_CONTROL_DB)return privateReply("Provide a valid match and your receipt ID.");
 try{
  const identity=await env.OPS_CONTROL_DB.prepare("SELECT tmid_number FROM player_records WHERE league_id=? AND discord_user_id=?").bind(leagueId,actor).first();
  const v=await readOwnedReceiptStatus(env.OPS_CONTROL_DB,env.RECORDINGS_BUCKET,{leagueId,sessionType:"matches",sessionId:matchId,receiptId,tmidNumber:identity?.tmid_number,discordUserId:actor,environment:env.ZENITH_COMPETITION_ENVIRONMENT??"production"});
  const r=v.receipt,p=v.progress,official=p.officialResult;
  return privateReply(["**Your recording receipt**", "Receipt: "+r.receiptId,"Source: "+r.source,
   "Archive: "+r.archiveState+(r.archiveState==="archive_recorded"?" (recorded metadata; body not reverified)":""),
   ...(r.archiveState==="archive_recorded"?["SHA-256: "+r.sha256,"Bytes: "+r.byteLength]:[]),
   "Claim: "+r.claimedFranchiseKey,"Recorded credit: "+(r.creditedFranchiseKey??"Uncredited"),"Processing: "+r.processingState,
   "Receipt scope: "+p.receiptScope,"Verification: "+p.verificationState,
   "Official result: "+(official?official.status+(official.status==="resolved"?" · "+official.sourceKind+" · "+official.matchOutcome+" · revision "+official.resultRevision:" (no confirmed current outcome)"):"not published"),
   "Archive and team receipt counts do not establish independent quorum."].join("\n").slice(0,1900));
 }catch{return privateReply("Receipt unavailable to your identity or current scope. Check the IDs and try again.");}
}
