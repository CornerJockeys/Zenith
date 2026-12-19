// Worker-owned player identity parity. No membership or role changes.
import { getPlayerIdentityByDiscord, getPlayerIdentityByTmid, parseTmid } from "./player-identity.js";
import { resolveTmioProfile } from "./player-records.js";
import { LEAGUE_GUILD_ID, DISCORD_GUILD_IDS, DISCORD_APPLICATION_ID } from "./discord-platform.js";

const snowflake = value => typeof value === "string" && /^\d{17,20}$/.test(value);
export function playerInteractionScope(interaction) {
  return interaction?.application_id === DISCORD_APPLICATION_ID &&
    DISCORD_GUILD_IDS.includes(interaction?.guild_id);
}
export async function lookupDiscordPlayer(db, leagueId, actorId, {user,tmid} = {}) {
  if (!snowflake(actorId)) return {error:"Discord could not identify your account."};
  if (user !== undefined && tmid !== undefined) return {error:"Choose either user or TMID, not both."};
  let identity;
  if (tmid !== undefined) {
    const number = parseTmid(tmid);
    if (!Number.isSafeInteger(number) || number < 1) return {error:"Enter a valid TMID, such as TM12."};
    identity = await getPlayerIdentityByTmid(db,leagueId,number);
  } else {
    const target = user ?? actorId;
    if (!snowflake(target)) return {error:"Choose a valid Discord user."};
    identity = await getPlayerIdentityByDiscord(db,leagueId,target);
  }
  return identity ? {tmid:identity.tmid,tmName:identity.tmName} : {error:"No registered Zenith player was found."};
}
export function safePlayerText(value) {
  return String(value ?? "").slice(0,256).replace(/[\r\n\t]/g," ").replace(/[\\*_~`|<>]/g,"\\$&");
}
export async function refreshDiscordNickname(env,leagueId,actorId,discordName,fetchImpl=fetch) {
  const db=env?.OPS_CONTROL_DB;
  if(!db || !snowflake(actorId)) return "Zenith could not identify your account.";
  const name=String(discordName??"").trim();
  if(!name || name.length>100) return "Discord display name is unavailable.";
  const player=await getPlayerIdentityByDiscord(db,leagueId,actorId);
  if(!player) return "Register your Zenith identity first.";
  const boundedFetch=(url,init={})=>fetchImpl(url,{...init,redirect:"error",signal:AbortSignal.timeout(8000)});
  const tmio=await resolveTmioProfile(player.tmioUrl,boundedFetch,env);
  if(!tmio.ok || tmio.profile.accountId!==player.tmAccountId) return "Trackmania.io could not refresh your linked account. Try again later.";
  // Compare the original binding and profile revision. Never insert or reactivate membership.
  const result=await db.prepare(`UPDATE player_records SET tm_name=?,discord_name=?,tmio_url=?,updated_at=?
    WHERE league_id=? AND tmid_number=? AND discord_user_id=? AND tm_account_id=?
    AND updated_at=? AND tm_name=? AND discord_name=? AND tmio_url=?`)
    .bind(tmio.profile.tmName,name,tmio.profile.tmioLink,Math.floor(Date.now()/1000),leagueId,
      player.tmidNumber,actorId,player.tmAccountId,player.updatedAt,player.tmName,player.discordName,player.tmioUrl).run();
  if(Number(result?.meta?.changes)!==1) return "Your identity changed during the refresh. Retry the command.";
  const refreshed="Trackmania name refreshed to **"+safePlayerText(tmio.profile.tmName)+"**.";
  const token=String(env?.DISCORD_BOT_TOKEN??"").trim();
  if(!token || !snowflake(LEAGUE_GUILD_ID)) return refreshed+" Discord nickname sync is not configured.";
  const current=await getPlayerIdentityByDiscord(db,leagueId,actorId);
  if(!current || current.tmidNumber!==player.tmidNumber || current.tmAccountId!==player.tmAccountId || current.tmName!==tmio.profile.tmName)
    return refreshed+" Your identity changed; Discord nickname was not updated.";
  const nickname=Array.from(current.tmName.trim()).slice(0,32).join("");
  if(!nickname) return refreshed+" Discord nickname was not updated.";
  try {
    const response=await boundedFetch("https://discord.com/api/v10/guilds/"+LEAGUE_GUILD_ID+"/members/"+actorId,{
      method:"PATCH",headers:{Authorization:"Bot "+token,"Content-Type":"application/json"},body:JSON.stringify({nick:nickname})
    });
    if(!response.ok) return refreshed+(response.status===404?" You are not in the league server.":response.status===403?" Discord denied nickname sync; check bot permissions.":" Discord nickname sync was not confirmed.");
    return refreshed+" Discord nickname synced to **"+safePlayerText(nickname)+"**."+(nickname!==current.tmName.trim()?" (Shortened to Discord's nickname limit.)":"");
  } catch {return refreshed+" Discord nickname sync was not confirmed. Retry if needed.";}
}
export function deferDiscordNickname(interaction,env,leagueId,actor,discordName,ctx,fetchImpl=fetch) {
  const token=interaction?.token;
  if(!playerInteractionScope(interaction)||!snowflake(actor?.id)||typeof token!=="string"||!/^[A-Za-z0-9._-]{1,512}$/.test(token)||!ctx?.waitUntil)
    return Response.json({type:4,data:{flags:64,content:"Nickname refresh is unavailable in this context.",allowed_mentions:{parse:[]}}});
  ctx.waitUntil((async()=>{
    let content;
    try {content=await refreshDiscordNickname(env,leagueId,actor.id,discordName,fetchImpl);}
    catch {content="Zenith could not confirm the nickname refresh. Check your identity and retry.";}
    try {
      const response=await fetchImpl("https://discord.com/api/v10/webhooks/"+DISCORD_APPLICATION_ID+"/"+token+"/messages/@original",{
        method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({content,allowed_mentions:{parse:[]}}),
        redirect:"error",signal:AbortSignal.timeout(8000)
      });
      if(!response.ok) console.warn("Zenith nickname response delivery unconfirmed");
    }catch{console.warn("Zenith nickname response delivery unconfirmed");}
  })());
  return Response.json({type:5,data:{flags:64}});
}
