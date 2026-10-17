import { parseMatchExport } from "./match-export-parser.js";
import { LEAGUE_GUILD_ID } from "./discord-platform.js";

const MAX_BYTES = 5 * 1024 * 1024;
const allowedGuild = String(LEAGUE_GUILD_ID);
const administrative = interaction => {
  try { return (BigInt(interaction?.member?.permissions ?? "0") & 8n) === 8n; }
  catch { return false; }
};

export function authorizeDevReplay(interaction) {
  return String(interaction?.guild_id ?? "") === allowedGuild && administrative(interaction);
}
function option(interaction, name) {
  return interaction?.data?.options?.find(o => o.name === name)?.value;
}
function report(parsed) {
  const lines = ["**Replay dry-run (NO DATABASE WRITES)**", 
    "Maps: " + parsed.maps.length,
    "Warmups: " + parsed.maps.reduce((n,m)=>n+m.warmupRoundCount,0),
    "Scoring rounds: " + parsed.maps.reduce((n,m)=>n+m.scoringRoundCount,0),
    ""];
  for (const map of parsed.maps) {
    lines.push("**" + String(map.name ?? map.uid ?? "Unknown").slice(0,80) + "**: " +
      map.scoringRoundCount + " scoring, " + map.warmupRoundCount + " warmup, " +
      map.spectators.length + " spectators");
  }
  if (parsed.warnings.length) {
    lines.push("", "Review signals: " + [...new Set(parsed.warnings.map(w=>w.code))].join(", "));
  }
  return lines.join("\n").slice(0,1850);
}
export async function processDevReplay(interaction, env) {
  const applicationId=String(interaction.application_id ?? "");
  const token=String(interaction.token ?? "");
  const webhook = "https://discord.com/api/v10/webhooks/" + applicationId + "/" + token + "/messages/@original";
  const update=async content=>{
    const response=await fetch(webhook,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({content,allowed_mentions:{parse:[]}})});
    if(!response.ok)console.error("Dev replay response update failed",response.status);
  };
  try {
    const id=String(option(interaction,"file")??"");
    const attachment=interaction?.data?.resolved?.attachments?.[id];
    if(!attachment)throw new Error("Discord did not supply the attached file.");
    if(!String(attachment.filename??"").toLowerCase().endsWith(".json"))throw new Error("This dry-run accepts JSON match exports only.");
    if(Number(attachment.size)>MAX_BYTES)throw new Error("File exceeds the 5 MiB development limit.");
    const url=new URL(String(attachment.url));
    if(url.protocol!=="https:" || !["cdn.discordapp.com","media.discordapp.net"].includes(url.hostname))throw new Error("Unexpected attachment location.");
    const response=await fetch(url.toString());
    if(!response.ok)throw new Error("Could not retrieve the Discord attachment.");
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength>MAX_BYTES)throw new Error("File exceeds the 5 MiB development limit.");
    const data=JSON.parse(new TextDecoder().decode(bytes));
    const count=option(interaction,"participants");
    const configuration=count==null?{}:{expectedParticipants:Number(count)};
    const parsed=parseMatchExport(data,configuration);
    await update(report(parsed));
  }catch(error){
    await update("Replay dry-run failed: " + String(error?.message??error).slice(0,300));
  }
}
