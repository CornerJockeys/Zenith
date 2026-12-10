import {normalizeRecorderPairingCode} from "./recorder-pairing.js";
import {fetchWithoutRedirect} from "./testing/no-redirect-fetch.js";
import {getLeagueSetting} from "./league-config.js";
import {readPanelJson} from "./testing/panel-http.js";
import {formatDiscordRecorderValidation} from "./discord-recorder-validation.js";
import {safePlayerText} from "./discord-player-identity.js";
import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID,LEAGUE_GUILD_ID} from "./discord-platform.js";
import {hasLeagueAdminAuthority} from "./staff-access.js";
import {getPlayerIdentityByDiscord} from "./player-identity.js";

const healthUrl="https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health";
const reply=content=>Response.json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const unavailable=()=>reply("**Zenith Testing — unavailable**\nSandbox readiness could not be confirmed. No test action was performed.");
export async function handleDiscordTestingPanel(interaction,env,leagueId,fetcher=fetch,ctx){
 const actor=interaction?.member?.user?.id;
 if(interaction?.type!==2||interaction?.data?.name!=="testing"||interaction?.application_id!==DISCORD_APPLICATION_ID||
 !interaction.guild_id||![STAFF_GUILD_ID,LEAGUE_GUILD_ID].filter(Boolean).includes(interaction.guild_id)||typeof actor!=="string"||!/^\d{5,32}$/.test(actor)||
 interaction.member.user.bot===true)return reply("Testing panel access denied.");
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||env.TEST_PANEL_ENABLED!=="true"||!env.OPS_CONTROL_DB)return unavailable();
 const options=interaction.data.options??[];
 const command=options[0],action=command?.name??"health";
 const args=command?.options??[];
 if(!Array.isArray(options)||options.length>1|| (options.length&&command?.type!==1)||!Array.isArray(args)||
 !["health","register","pair","validate"].includes(action)||
 (["health","validate"].includes(action)?args.length!==0:args.length!==1||args[0]?.type!==3||args[0]?.name!==(action==="pair"?"code":"tmio")||typeof args[0]?.value!=="string"))return reply("Testing panel access denied.");
 const authorized=async()=>{
  const db=env.OPS_CONTROL_DB;
  if(interaction.guild_id===STAFF_GUILD_ID&&(await getPlayerIdentityByDiscord(db,leagueId,actor))?.membershipStatus==="active"&&await hasLeagueAdminAuthority(db,leagueId,actor))return true;
  if(interaction.guild_id!==LEAGUE_GUILD_ID||!LEAGUE_GUILD_ID||!/^\d{17,20}$/.test(actor))return false;
  const role=await getLeagueSetting(db,leagueId,"discord.role.testing");
  const token=String(env.DISCORD_BOT_TOKEN??"").trim();
  if(typeof role!=="string"||!/^\d{17,20}$/.test(role)||role===LEAGUE_GUILD_ID||!token)return false;
  if(!Array.isArray(interaction.member.roles)||!interaction.member.roles.includes(role))return false;
  try{
   const r=await fetchWithoutRedirect(fetcher,"https://discord.com/api/v10/guilds/"+LEAGUE_GUILD_ID+"/members/"+actor,{method:"GET",signal:AbortSignal.timeout(750),headers:{Authorization:"Bot "+token}});
   if(!r.ok)return false;
   const member=await readPanelJson(r,32768);
   return member?.user?.id===actor&&member.user.bot!==true&&member.pending!==true&&Array.isArray(member.roles)&&member.roles.includes(role)&&await getLeagueSetting(db,leagueId,"discord.role.testing")===role;
  }catch{return false;}
 };
 try{
  if(!await authorized())return reply("Testing panel access denied.");
  if(action!=="health"){
   const secret=env.TEST_PANEL_SERVICE_SECRET,token=interaction.token;
   if(typeof secret!=="string"||! /^[0-9a-f]{64}$/.test(secret)||!ctx?.waitUntil||typeof token!=="string"||! /^[A-Za-z0-9._-]{1,512}$/.test(token))return unavailable();
   const value=args[0]?.value;
   if(action==="register"&&(!value||value.length>300)||action==="pair"&&!normalizeRecorderPairingCode(value))return reply("Invalid testing input.");
   const name=String(interaction.member.user.global_name||interaction.member.user.username||"").trim();
   if(action==="register"&&(!name||name.length>100))return reply("Discord display name unavailable.");
   ctx.waitUntil((async()=>{
    let content="Testing action could not be confirmed. Check the current state before retrying.";
    try{
     if(await authorized()){
      const payload={actor,issuedAt:Math.floor(Date.now()/1000),action,...(action==="register"?{name,tmio:value}:action==="pair"?{code:normalizeRecorderPairingCode(value)}:{})};
      const r=await fetchWithoutRedirect(fetcher,healthUrl.replace(/health$/,"panel"),{method:"POST",signal:AbortSignal.timeout(12000),headers:{"Content-Type":"application/json",Authorization:"Bearer "+secret},body:JSON.stringify(payload)});
      const data=await readPanelJson(r);
      if(await authorized()){
       if(r.ok&&data.environment==="testing"){
        if(action==="register"&&data.status==="registered"&&/^TM[1-9]\d*$/.test(data.tmid))content="Test identity linked: "+data.tmid+" — "+safePlayerText(data.tmName);
        if(action==="pair"&&data.status==="approved")content="Test recorder pairing approved. Complete pairing in the plugin.";
        if(action==="validate")content=formatDiscordRecorderValidation(data);
       }else if(["invalid_tmio_link","tmio_player_not_found","tmio_unavailable","tm_account_already_registered","discord_already_registered","registered_player_required","pairing_not_available"].includes(data.error))content="Testing action rejected: "+data.error+".";
      }else content="Testing access revoked. Any already accepted sandbox action may have completed.";
     }else content="Testing panel access denied.";
    }catch{}
    try{await fetchWithoutRedirect(fetcher,"https://discord.com/api/v10/webhooks/"+DISCORD_APPLICATION_ID+"/"+token+"/messages/@original",{method:"PATCH",signal:AbortSignal.timeout(8000),headers:{"Content-Type":"application/json"},body:JSON.stringify({content:"**Zenith Testing — isolated sandbox**\n"+content,allowed_mentions:{parse:[]}})});}catch{}
   })());
   return Response.json({type:5,data:{flags:64}});
  }
  const response=await fetchWithoutRedirect(fetcher,healthUrl,{method:"GET",signal:AbortSignal.timeout(1000),headers:{Accept:"application/json"}});
  if(!response.ok)return unavailable();
  const length=response.headers.get("content-length");
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>1024))return unavailable();
  const reader=response.body?.getReader();if(!reader)return unavailable();
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024){await reader.cancel();return unavailable();}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  const health=JSON.parse(new TextDecoder().decode(bytes));
  if(health?.status!=="ok"||health.environment!=="testing"||typeof health.commissioned!=="boolean")return unavailable();
  if(!await authorized())return reply("Testing panel access denied.");
  return reply("**Zenith Testing — isolated sandbox**\nRecorder sandbox configuration: "+(health.commissioned?"commissioned":"not commissioned")+".\nRead-only health check. Use /testing register, pair or validate when the scoped service is commissioned. Match/scrim controls are not enabled here yet. No production competition changes.");
 }catch{return unavailable();}
}
