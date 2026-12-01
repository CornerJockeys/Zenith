// IF Discord ownership inventory. Explicit operator run, GET only; no registration.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const API = "https://discord.com/api/v10";
const snowflake = v => typeof v === "string" && /^\d{17,20}$/.test(v);
const owners = new Set(["worker", "ops", "scrim"]);
const fields = ["name","type","description","required","autocomplete","min_value","max_value","min_length","max_length","channel_types","default_member_permissions","dm_permission","nsfw","integration_types","contexts","handler"];
function command(c) {
  const out = Object.fromEntries(fields.filter(k => Object.hasOwn(c,k)).map(k => [k,c[k]]));
  if(Array.isArray(c.options)) out.options = c.options.map(command);
  if(Array.isArray(c.choices)) out.choices = c.choices.map(({name,value}) => ({name,value}));
  return out;
}
export async function inventory({owner, token, guildIds, configuredApplicationId, fetchImpl=fetch}) {
  if(!owners.has(owner) || typeof token !== "string" || !token.trim() || !Array.isArray(guildIds) ||
    guildIds.length < 1 || guildIds.length > 10 || !guildIds.every(snowflake) || new Set(guildIds).size !== guildIds.length)
    throw new Error("Invalid owner, token or explicit guild scope");
  async function get(path) {
    try {
      const r = await fetchImpl(API+path,{method:"GET",headers:{Authorization:"Bot "+token},redirect:"error",signal:AbortSignal.timeout(15000)});
      if(!r.ok) return {status:r.status};
      return {status:r.status,value:await r.json()};
    } catch { return {status:"unavailable"}; }
  }
  const application=await get("/oauth2/applications/@me");
  const bot=await get("/users/@me");
  const appId=application.value?.id;
  const botId=bot.value?.id;
  const verified=snowflake(appId)&&snowflake(botId)&&bot.value?.bot===true&&
    (!application.value?.bot?.id||application.value.bot.id===botId);
  const result={mode:"read_only_discord_inventory",owner,applicationStatus:application.status,botStatus:bot.status,
    applicationId:snowflake(appId)?appId:null,botUserId:snowflake(botId)?botId:null,identityVerified:verified,
    configuredApplicationMatches:snowflake(appId)&&snowflake(configuredApplicationId)?appId===configuredApplicationId:null,
    interactionEndpoint:application.value&&Object.hasOwn(application.value,"interactions_endpoint_url")?
      (application.value.interactions_endpoint_url?"configured":"not_configured"):"unknown",
    global:null,guilds:[]};
  if(!verified) return result;
  const list=async path=>{const r=await get(path);return {status:r.status,commands:Array.isArray(r.value)?r.value.map(command):null};};
  result.global=await list("/applications/"+appId+"/commands");
  for(const id of guildIds){
    const guild=await get("/guilds/"+id);
    const accessible=guild.status===200&&guild.value?.id===id;
    result.guilds.push({guildId:id,accessStatus:guild.status,accessible,
      commandInventory:accessible?await list("/applications/"+appId+"/guilds/"+id+"/commands"):null});
  }
  return result;
}
async function main(){
  const [owner,...guildArgs]=process.argv.slice(2);
  if(!owners.has(owner)) throw new Error("Usage: node scripts/inspect-discord-ownership.mjs worker|ops|scrim [guild-id ...]");
  const platform=JSON.parse(await readFile(new URL("../config/leagues/Zenith/platform.json",import.meta.url),"utf8"));
  const guildIds=guildArgs.length?guildArgs:(owner==="scrim"?[]:platform.discord.guildIds);
  const result=await inventory({owner,token:process.env.ZENITH_DISCORD_INSPECT_TOKEN,guildIds,configuredApplicationId:owner==="scrim"?null:platform.discord.applicationId});
  console.log(JSON.stringify(result,null,2));
  if(!result.identityVerified || result.global?.commands===null || result.guilds.some(g=>!g.accessible||g.commandInventory?.commands===null))process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error("Inventory failed; check owner, guild scope and locally supplied bot credential. No command writes performed.");process.exitCode=1;});
}
