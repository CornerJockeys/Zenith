// Scoped command creation only. Default is read-only.
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

export const launchDefinition = {name:"launch",description:"Open the Zenith league Activity.",type:1};

export function planLaunch(commands, applicationId) {
  if(!Array.isArray(commands)) throw Error("Invalid command inventory");
  const matches=commands.filter(c=>c.type===1&&c.name==="launch");
  if(matches.length>1) throw Error("Duplicate launch commands");
  if(!matches.length) return "create";
  const c=matches[0];
  if(c.application_id!==applicationId||!/^\d{17,20}$/.test(c.id)||
     c.description!==launchDefinition.description||(c.options?.length??0)!==0)
    throw Error("Existing /launch differs; manual review required");
  return "unchanged";
}

async function main() {
  if(process.argv.slice(2).some(x=>x!=="--apply")) throw Error("Unknown argument");
  const apply=process.argv.includes("--apply"),token=process.env.ZENITH_DISCORD_INSPECT_TOKEN;
  if(!token) throw Error("Missing Discord bot credential");
  const {discord}=JSON.parse(await readFile(new URL("../config/leagues/Zenith/platform.json",import.meta.url),"utf8"));
  const appId=String(discord.applicationId),guilds=discord.guildIds.map(String);
  if(!/^\d{17,20}$/.test(appId)||guilds.length!==2||new Set(guilds).size!==2||
     guilds.some(g=>!/^\d{17,20}$/.test(g))) throw Error("Unexpected configured scope");
  async function api(path,method="GET",body) {
    const r=await fetch("https://discord.com/api/v10"+path,{method,redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{Authorization:"Bot "+token,...(body?{"Content-Type":"application/json"}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok) throw Error("Discord "+method+" failed with HTTP "+r.status);
    return r.json();
  }
  const app=await api("/oauth2/applications/@me"),bot=await api("/users/@me");
  if(app.id!==appId||bot.bot!==true||(app.bot?.id&&app.bot.id!==bot.id))
    throw Error("Discord application identity mismatch");
  const endpoint=new URL(app.interactions_endpoint_url||"https://invalid.example/");
  if(endpoint.origin!=="https://zenith-api.zenithtrackmania.workers.dev"||endpoint.pathname!=="/interactions"||endpoint.search||endpoint.hash)
    throw Error("Unexpected Discord interaction endpoint");
  const plans=[];
  for(const guild of guilds) {
    const info=await api("/guilds/"+guild);
    if(info.id!==guild) throw Error("Guild identity mismatch");
    const path="/applications/"+appId+"/guilds/"+guild+"/commands";
    plans.push({guild,path,action:planLaunch(await api(path),appId)});
  }
  console.log(JSON.stringify({mode:apply?"apply":"read_only",plans:plans.map(({guild,action})=>({guild,action}))}));
  if(!apply) return;
  for(const {guild,path} of plans) {
    const action=planLaunch(await api(path),appId);
    if(action==="create") await api(path,"POST",launchDefinition);
    if(planLaunch(await api(path),appId)!=="unchanged") throw Error("Launch verification failed");
    console.log("Verified /launch in guild "+guild);
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
