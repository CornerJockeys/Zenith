// One-purpose, scoped Discord command maintenance. Default is read-only.
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";

export function planPlayerRegistrationRemoval(commands, applicationId) {
  if (!Array.isArray(commands)) throw Error("Invalid command inventory");
  const roots=commands.filter(c=>c.type===1&&c.name==="player");
  if (roots.length!==1) throw Error("Expected exactly one guild player command");
  const root=roots[0];
  if(root.application_id!==applicationId||!/^\d{17,20}$/.test(root.id)||!Array.isArray(root.options))
    throw Error("Unexpected player command ownership or shape");
  const names=root.options.map(o=>o.name);
  if(new Set(names).size!==names.length||!names.includes("show")||!names.includes("nickname"))
    throw Error("Expected player show and nickname options");
  const removed=root.options.filter(o=>o.name==="register");
  if(removed.length>1||removed.some(o=>![1,2].includes(o.type))) throw Error("Unexpected register option");
  return {id:root.id, before:root.options, after:root.options.filter(o=>o.name!=="register"), changed:removed.length===1};
}

async function main() {
  const apply=process.argv.includes("--apply");
  if(process.argv.slice(2).some(x=>x!=="--apply")) throw Error("Unknown argument");
  const token=process.env.ZENITH_DISCORD_INSPECT_TOKEN;
  if(!token) throw Error("Missing Discord bot credential");
  const {discord}=JSON.parse(await readFile(new URL("../config/leagues/Zenith/platform.json",import.meta.url),"utf8"));
  const appId=String(discord.applicationId), guilds=discord.guildIds.map(String);
  if(!/^\d{17,20}$/.test(appId)||guilds.length!==2||new Set(guilds).size!==2||guilds.some(g=>!/^\d{17,20}$/.test(g))) throw Error("Unexpected configured scope");
  async function api(path,method="GET",body) {
    const r=await fetch("https://discord.com/api/v10"+path,{method,redirect:"error",signal:AbortSignal.timeout(15000),
      headers:{Authorization:"Bot "+token,...(body?{"Content-Type":"application/json"}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok)throw Error("Discord "+method+" failed with HTTP "+r.status);
    return r.json();
  }
  const app=await api("/oauth2/applications/@me"),bot=await api("/users/@me");
  if(app.id!==appId||bot.bot!==true||(app.bot?.id&&app.bot.id!==bot.id)) throw Error("Discord application identity mismatch");
  const endpoint=new URL(app.interactions_endpoint_url||"https://invalid.example/");
  if(endpoint.origin!=="https://zenith-api.zenithtrackmania.workers.dev"||endpoint.pathname!=="/interactions"||endpoint.search||endpoint.hash)
    throw Error("Discord interaction endpoint is not the expected production Worker");
  const global=await api("/applications/"+appId+"/commands");
  if(!Array.isArray(global)||global.some(c=>c.name==="player")) throw Error("Unexpected global player command");
  const plans=[];
  for(const guild of guilds) {
    const path="/applications/"+appId+"/guilds/"+guild+"/commands";
    const plan=planPlayerRegistrationRemoval(await api(path),appId);
    plans.push({guild,path,...plan});
  }
  console.log(JSON.stringify({mode:apply?"apply":"read_only",applicationVerified:true,guilds:plans.map(p=>({guild:p.guild,removeRegister:p.changed,remaining:p.after.map(o=>o.name)}))}));
  if(!apply)return;
  for(const plan of plans) {
    if(!plan.changed)continue;
    const fresh=planPlayerRegistrationRemoval(await api(plan.path),appId);
    if(fresh.id!==plan.id||!isDeepStrictEqual(fresh.before,plan.before))throw Error("Command changed since preflight; stopped");
    await api(plan.path+"/"+plan.id,"PATCH",{options:plan.after});
    const verified=planPlayerRegistrationRemoval(await api(plan.path),appId);
    if(verified.id!==plan.id||!isDeepStrictEqual(verified.before,plan.after)||verified.changed)
      throw Error("Post-update command verification failed");
    console.log("Verified guild "+plan.guild+" player options");
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
