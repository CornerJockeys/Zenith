// Purpose-specific Discord checks. No permission changes, role grants or
// provider writes. Exact audience equivalence is a conservative technical
// check, not a claim that the existing audience is approved by league policy.
import {serviceDestinationDefinitions} from "./discord-service-destination-drafts.js";
import {TICKETING_CONFIG} from "./discord-platform.js";
const snow=x=>typeof x==="string"&&/^[1-9]\d{9,24}$/.test(x);
const fail=x=>{throw Error(x);};
const ADMIN=8n,VIEW=1n<<10n,SEND=1n<<11n,EMBED=1n<<14n,ATTACH=1n<<15n,HISTORY=1n<<16n,MANAGE_THREADS=1n<<34n,PRIVATE_THREADS=1n<<36n,SEND_THREADS=1n<<38n;
const bits=x=>{if(typeof x!=="string"||!/^\d{1,30}$/.test(x))fail("destination_validation_unavailable");return BigInt(x);};
const apply=(p,d,a)=>(p&~d)|a;
function parseChannel(c,guild,id){
 if(!c||c.id!==id||c.guild_id!==guild||c.type!==0||typeof c.name!=="string"||!c.name||c.name.length>100||!Array.isArray(c.permission_overwrites))fail("destination_channel_invalid");
 const seen=new Set(),rows=[];
 for(const x of c.permission_overwrites){
  if(!snow(x?.id)||![0,1].includes(x.type)||seen.has(x.type+":"+x.id))fail("destination_validation_unavailable");
  seen.add(x.type+":"+x.id);
  const allow=bits(x.allow),deny=bits(x.deny);if(allow&deny)fail("destination_validation_unavailable");
  rows.push({id:x.id,type:x.type,allow,deny});
 }
 return rows;
}
function parseRoles(roles,guild){
 if(!Array.isArray(roles))fail("destination_validation_unavailable");
 const map=new Map();
 for(const r of roles){if(!snow(r?.id)||map.has(r.id))fail("destination_validation_unavailable");map.set(r.id,bits(r.permissions));}
 if(!map.has(guild))fail("destination_validation_unavailable");
 return map;
}
function effective(guild,roleIds,user,roles,rows){
 let p=roles.get(guild);
 for(const id of roleIds){if(!roles.has(id))fail("destination_validation_unavailable");p|=roles.get(id);}
 if(p&ADMIN)return {admin:true,p};
 const everyone=rows.find(x=>x.type===0&&x.id===guild);
 if(everyone)p=apply(p,everyone.deny,everyone.allow);
 let deny=0n,allow=0n;
 for(const x of rows)if(x.type===0&&x.id!==guild&&roleIds.includes(x.id)){deny|=x.deny;allow|=x.allow;}
 p=apply(p,deny,allow);
 const own=rows.find(x=>x.type===1&&x.id===user);
 if(own)p=apply(p,own.deny,own.allow);
 return {admin:false,p};
}
const audience=rows=>JSON.stringify(rows.filter(x=>(x.allow|x.deny)&VIEW).map(x=>[x.type,x.id,Boolean(x.allow&VIEW),Boolean(x.deny&VIEW)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
function checkRestricted(guild,rows,roles,botId,staffRoles=null){
 // Without explicit @everyone VIEW denial, any other role's base guild
 // permissions could expose the channel. Administrator/owner bypass is
 // inherent to Discord and must be reviewed during commissioning.
 const everyone=rows.find(x=>x.type===0&&x.id===guild);
 if(!everyone||!(everyone.deny&VIEW)||roles.get(guild)&ADMIN)fail("destination_privacy_unconfirmed");
 for(const x of rows){
  if(x.type===0&&!roles.has(x.id))fail("destination_validation_unavailable");
  if(!(x.allow&VIEW))continue;
  if(x.type===1&&x.id!==botId)fail("destination_privacy_unconfirmed");
  if(x.type===0&&staffRoles&&!staffRoles.includes(x.id))fail("destination_privacy_unconfirmed");
 }
}
function required(key){
 if(key==="ticket_parent")return VIEW|SEND|EMBED|HISTORY|MANAGE_THREADS|PRIVATE_THREADS|SEND_THREADS;
 if(key==="ticket_transcripts")return VIEW|SEND|EMBED|ATTACH;
 if(key==="season_registration_notice"||key==="season_registration_approval")return VIEW|SEND|EMBED;
 if(key==="registration_log"||key.startsWith("ticket_staff."))return VIEW|SEND;
 fail("destination_validation_unavailable");
}
export async function validateServiceChannel({key,guildId,channelId,legacyChannelId,applicationId,staffRoles=null},lookup){
 if(!snow(guildId)||!snow(channelId)||!snow(applicationId)||typeof lookup!=="function")fail("destination_validation_unavailable");
 if(!["ticket_parent","ticket_transcripts","registration_log","season_registration_notice","season_registration_approval"].includes(key)&&!(typeof key==="string"&&key.startsWith("ticket_staff.")))fail("destination_validation_unavailable");
 const seasonal=key==="season_registration_notice";
 if((seasonal||key==="season_registration_approval")&&channelId!==legacyChannelId)fail("destination_privacy_unconfirmed");
 if((seasonal||key.startsWith("ticket_staff."))&&(!Array.isArray(staffRoles)||!staffRoles.length||staffRoles.some(x=>!snow(x)||x===guildId)))fail("destination_privacy_unconfirmed");
 const [app,bot,channel]=await Promise.all([lookup("/oauth2/applications/@me"),lookup("/users/@me"),lookup("/channels/"+channelId)]);
 if(app?.id!==applicationId||bot?.bot!==true||!snow(bot.id))fail("destination_application_mismatch");
 const rows=parseChannel(channel,guildId,channelId);
 const [member,rawRoles]=await Promise.all([lookup("/guilds/"+guildId+"/members/"+bot.id),lookup("/guilds/"+guildId+"/roles")]);
 if(member?.user?.id!==bot.id||!Array.isArray(member.roles)||member.roles.some(x=>!snow(x)))fail("destination_validation_unavailable");
 const roles=parseRoles(rawRoles,guildId);
 for(const x of rows)if(x.type===0&&!roles.has(x.id))fail("destination_validation_unavailable");
 const p=effective(guildId,member.roles,bot.id,roles,rows),need=required(key);
 if(!p.admin&&(p.p&need)!==need)fail("destination_permissions_missing");
 // Every reassignment preserves the current channel's VIEW policy exactly.
 // For private content also reject public/individual grants and any staff
 // role grant not included in the configured ticket tag.
 const restricted=seasonal||key==="ticket_transcripts"||key.startsWith("ticket_staff.");
 if(restricted)checkRestricted(guildId,rows,roles,bot.id,seasonal||key.startsWith("ticket_staff.")?staffRoles:null);
 // Registration notices must be readable by each configured staff rank, not
 // only by a subset of departments. Conservative single-role verification.
 if(seasonal)for(const roleId of staffRoles){
  const access=effective(guildId,[roleId],null,roles,rows);
  if(!access.admin&&!(access.p&VIEW))fail("destination_privacy_unconfirmed");
 }
 if(channelId!==legacyChannelId){
  if(!snow(legacyChannelId))fail("destination_privacy_unconfirmed");
  const baseline=parseChannel(await lookup("/channels/"+legacyChannelId),guildId,legacyChannelId);
  if(restricted)checkRestricted(guildId,baseline,roles,bot.id,key.startsWith("ticket_staff.")?staffRoles:null);
  if(audience(rows)!==audience(baseline))fail("destination_privacy_unconfirmed");
 }
 return {applicationId,channelId,guildId,channelName:channel.name,privacy:restricted?"restricted_baseline":"baseline_equivalent"};
}
export async function validateWorkerServiceChannel(env,key,id,lookup=null){
 const def=serviceDestinationDefinitions().find(d=>d.key===key&&d.consumers.includes("worker"));
 if(!def||env?.ZENITH_COMPETITION_ENVIRONMENT!=="production"||!snow(env.DISCORD_APPLICATION_ID)||typeof env.DISCORD_BOT_TOKEN!=="string"||!env.DISCORD_BOT_TOKEN.trim())fail("destination_validation_unavailable");
 const get=lookup??(async path=>{const r=await fetch("https://discord.com/api/v10"+path,{headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},redirect:"error",signal:AbortSignal.timeout(7000)});if(!r.ok)fail("destination_validation_unavailable");return r.json();});
 if(id===null){const [app,bot]=await Promise.all([get("/oauth2/applications/@me"),get("/users/@me")]);if(app?.id!==env.DISCORD_APPLICATION_ID||bot?.bot!==true||!snow(bot.id))fail("destination_application_mismatch");return {applicationId:app.id,channelId:null,guildId:def.guildId};}
 const staffRoles=key.startsWith("ticket_staff.")?TICKETING_CONFIG?.tags?.find(t=>"ticket_staff."+t.id===key)?.staffRoleIds:null;
 return validateServiceChannel({key,guildId:def.guildId,channelId:id,legacyChannelId:def.legacyChannelId,applicationId:env.DISCORD_APPLICATION_ID,staffRoles},get);
}
