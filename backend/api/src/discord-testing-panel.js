import {DISCORD_APPLICATION_ID,STAFF_GUILD_ID} from "./discord-platform.js";
import {hasLeagueAdminAuthority} from "./staff-access.js";
import {getPlayerIdentityByDiscord} from "./player-identity.js";

const healthUrl="https://zenith-api-test.zenithtrackmania.workers.dev/v1/sandbox/health";
const reply=content=>Response.json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const unavailable=()=>reply("**Zenith Testing — unavailable**\nSandbox readiness could not be confirmed. No test action was performed.");
export async function handleDiscordTestingPanel(interaction,env,leagueId,fetcher=fetch){
 const actor=interaction?.member?.user?.id;
 if(interaction?.type!==2||interaction?.data?.name!=="testing"||interaction?.application_id!==DISCORD_APPLICATION_ID||
 !STAFF_GUILD_ID||interaction.guild_id!==STAFF_GUILD_ID||typeof actor!=="string"||!/^\d{5,32}$/.test(actor)||
 interaction.member.user.bot===true||interaction.data.options?.length)return reply("Testing panel access denied.");
 if(env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||env.TEST_CONTROL_DB||env.TEST_RECORDINGS_BUCKET||env.TEST_PANEL_ENABLED!=="true"||!env.OPS_CONTROL_DB)return unavailable();
 const authorized=async()=> (await getPlayerIdentityByDiscord(env.OPS_CONTROL_DB,leagueId,actor))?.membershipStatus==="active"&&await hasLeagueAdminAuthority(env.OPS_CONTROL_DB,leagueId,actor);
 try{
  if(!await authorized())return reply("Testing panel access denied.");
  const response=await fetcher(healthUrl,{method:"GET",redirect:"error",signal:AbortSignal.timeout(1000),headers:{Accept:"application/json"}});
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
  return reply("**Zenith Testing — isolated sandbox**\nRecorder sandbox configuration: "+(health.commissioned?"commissioned":"not commissioned")+".\nRead-only health check. Player registration, pairing and match/scrim controls are not enabled here yet. No production competition changes.");
 }catch{return unavailable();}
}
