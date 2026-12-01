// Keep purpose/visibility parity with backend/api/src/discord-service-channel-validation.js.
// The gateway bot must prove its own permissions, not trust the Worker's bot.
import {ChannelType,type Client,type Guild,type TextChannel} from 'discord.js';
import {OpsChannelConfigClient} from '../integrations/channel-config-api.js';
const snow=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{9,24}$/.test(x);
const fail=(code:string):never=>{throw Error(code);};
const ADMIN=8n,VIEW=1n<<10n,SEND=1n<<11n,EMBED=1n<<14n,ATTACH=1n<<15n,HISTORY=1n<<16n,MANAGE_THREADS=1n<<34n,PRIVATE_THREADS=1n<<36n,SEND_THREADS=1n<<38n;
const bits=(x:unknown):bigint=>{if(typeof x!=='string'||!/^\d{1,30}$/.test(x))return fail('destination_validation_unavailable');return BigInt(x);};
type Overwrite={id:string;type:0|1;allow:bigint;deny:bigint};
type Lookup=(path:string)=>Promise<any>;
type Input={key:string;guildId:string;channelId:string;legacyChannelId:string;applicationId:string;staffRoles?:string[]|null};
function parseChannel(c:any,guild:string,id:string):Overwrite[]{
 if(!c||c.id!==id||c.guild_id!==guild||c.type!==0||typeof c.name!=='string'||!c.name||c.name.length>100||!Array.isArray(c.permission_overwrites))return fail('destination_channel_invalid');
 const seen=new Set<string>(),rows:Overwrite[]=[];
 for(const x of c.permission_overwrites){
  if(!snow(x?.id)||![0,1].includes(x.type)||seen.has(x.type+':'+x.id))return fail('destination_validation_unavailable');
  seen.add(x.type+':'+x.id);
  const allow=bits(x.allow),deny=bits(x.deny);if(allow&deny)return fail('destination_validation_unavailable');
  rows.push({id:x.id,type:x.type,allow,deny});
 }
 return rows;
}
function parseRoles(raw:any,guild:string):Map<string,bigint>{
 if(!Array.isArray(raw))return fail('destination_validation_unavailable');
 const map=new Map<string,bigint>();
 for(const r of raw){if(!snow(r?.id)||map.has(r.id))return fail('destination_validation_unavailable');map.set(r.id,bits(r.permissions));}
 if(!map.has(guild))return fail('destination_validation_unavailable');
 return map;
}
const apply=(p:bigint,d:bigint,a:bigint)=>(p&~d)|a;
function effective(guild:string,ids:string[],user:string,roles:Map<string,bigint>,rows:Overwrite[]){
 let p=roles.get(guild)!;
 for(const id of ids){const v=roles.get(id);if(v===undefined)return fail('destination_validation_unavailable');p|=v;}
 if(p&ADMIN)return {admin:true,p};
 const everyone=rows.find(x=>x.type===0&&x.id===guild);
 if(everyone)p=apply(p,everyone.deny,everyone.allow);
 let deny=0n,allow=0n;
 for(const x of rows)if(x.type===0&&x.id!==guild&&ids.includes(x.id)){deny|=x.deny;allow|=x.allow;}
 p=apply(p,deny,allow);
 const own=rows.find(x=>x.type===1&&x.id===user);
 if(own)p=apply(p,own.deny,own.allow);
 return {admin:false,p};
}
const audience=(rows:Overwrite[])=>JSON.stringify(rows.filter(x=>(x.allow|x.deny)&VIEW).map(x=>[x.type,x.id,Boolean(x.allow&VIEW),Boolean(x.deny&VIEW)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
function restricted(guild:string,rows:Overwrite[],roles:Map<string,bigint>,botId:string,staffRoles:string[]|null){
 const everyone=rows.find(x=>x.type===0&&x.id===guild);
 if(!everyone||!(everyone.deny&VIEW)||(roles.get(guild)!&ADMIN))return fail('destination_privacy_unconfirmed');
 for(const x of rows){
  if(x.type===0&&!roles.has(x.id))return fail('destination_validation_unavailable');
  if(!(x.allow&VIEW))continue;
  if(x.type===1&&x.id!==botId)return fail('destination_privacy_unconfirmed');
  if(x.type===0&&staffRoles&&!staffRoles.includes(x.id))return fail('destination_privacy_unconfirmed');
 }
}
function required(key:string){
 if(key==='ticket_parent')return VIEW|SEND|EMBED|HISTORY|MANAGE_THREADS|PRIVATE_THREADS|SEND_THREADS;
 if(key==='ticket_transcripts')return VIEW|SEND|EMBED|ATTACH;
 if(key==='registration_log'||key.startsWith('ticket_staff.'))return VIEW|SEND;
 return fail('destination_validation_unavailable');
}
export async function validateOpsServiceChannel({key,guildId,channelId,legacyChannelId,applicationId,staffRoles=null}:Input,lookup:Lookup){
 if(!snow(guildId)||!snow(channelId)||!snow(applicationId))return fail('destination_validation_unavailable');
 const need=required(key),staff=key.startsWith('ticket_staff.'),privateRoute=key==='ticket_transcripts'||staff;
 if(staff&&(!Array.isArray(staffRoles)||!staffRoles.length||staffRoles.some(x=>!snow(x))))return fail('destination_privacy_unconfirmed');
 const [app,bot,channel]=await Promise.all([lookup('/oauth2/applications/@me'),lookup('/users/@me'),lookup('/channels/'+channelId)]);
 if(app?.id!==applicationId||bot?.bot!==true||!snow(bot.id))return fail('destination_application_mismatch');
 const rows=parseChannel(channel,guildId,channelId);
 const [member,rawRoles]=await Promise.all([lookup('/guilds/'+guildId+'/members/'+bot.id),lookup('/guilds/'+guildId+'/roles')]);
 if(member?.user?.id!==bot.id||!Array.isArray(member.roles)||member.roles.some((x:unknown)=>!snow(x)))return fail('destination_validation_unavailable');
 const roles=parseRoles(rawRoles,guildId);
 for(const x of rows)if(x.type===0&&!roles.has(x.id))return fail('destination_validation_unavailable');
 const p=effective(guildId,member.roles,bot.id,roles,rows);
 if(!p.admin&&(p.p&need)!==need)return fail('destination_permissions_missing');
 if(privateRoute)restricted(guildId,rows,roles,bot.id,staff?staffRoles:null);
 if(channelId!==legacyChannelId){
  if(!snow(legacyChannelId))return fail('destination_privacy_unconfirmed');
  const baseline=parseChannel(await lookup('/channels/'+legacyChannelId),guildId,legacyChannelId);
  if(privateRoute)restricted(guildId,baseline,roles,bot.id,staff?staffRoles:null);
  if(audience(rows)!==audience(baseline))return fail('destination_privacy_unconfirmed');
 }
 return {botId:bot.id,applicationId,channelId,guildId};
}
export class OpsServiceChannelResolver {
 private readonly lookup:Lookup;
 constructor(private readonly client:Client,private readonly config:OpsChannelConfigClient,private readonly applicationId:string,token:string,lookup?:Lookup){
  if(!snow(applicationId)||!token.trim())fail('destination_validation_unavailable');
  this.lookup=lookup??(async path=>{
   const r=await fetch('https://discord.com/api/v10'+path,{headers:{Authorization:'Bot '+token},redirect:'error',signal:AbortSignal.timeout(7000)});
   if(!r.ok)return fail('destination_validation_unavailable');return r.json();
  });
 }
 async prove(key:string,guildId:string,channelId:string|null,legacyChannelId:string,staffRoles:string[]|null=null):Promise<void>{
  if(channelId===null){
   const [app,bot]=await Promise.all([this.lookup('/oauth2/applications/@me'),this.lookup('/users/@me')]);
   if(app?.id!==this.applicationId||bot?.bot!==true||!snow(bot.id)||bot.id!==this.client.user?.id)return fail('destination_application_mismatch');
   return;
  }
  const proof=await validateOpsServiceChannel({key,guildId,channelId,legacyChannelId,applicationId:this.applicationId,staffRoles},this.lookup);
  if(proof.botId!==this.client.user?.id)return fail('destination_application_mismatch');
 }
 async resolve(guild:Guild,key:string,legacyChannelId:string,staffRoles:string[]|null=null,expected?:{revision:number;scope:string}):Promise<TextChannel|null>{
  const before=await this.config.read(key,guild.id);
  if(expected&&(before.revision!==expected.revision||before.scope!==expected.scope))return fail('destination_revision_conflict');
  if(before.revision>0&&before.opsApplicationId!==this.applicationId)return fail('destination_application_mismatch');
  if(before.state==='disabled')return null;
  if(before.state!=='candidate'||!snow(before.channelId))return fail('destination_validation_unavailable');
  const proof=await validateOpsServiceChannel({key,guildId:guild.id,channelId:before.channelId,legacyChannelId,applicationId:this.applicationId,staffRoles},this.lookup);
  if(proof.botId!==this.client.user?.id)return fail('destination_application_mismatch');
  const channel=await guild.channels.fetch(before.channelId,{force:true});
  if(channel?.type!==ChannelType.GuildText||channel.id!==before.channelId||channel.guildId!==guild.id)return fail('destination_channel_invalid');
  const after=await this.config.read(key,guild.id);
  if(after.state!=='candidate'||after.scope!==before.scope||after.channelId!==before.channelId||after.revision!==before.revision||after.opsApplicationId!==before.opsApplicationId)return fail('destination_revision_conflict');
  return channel;
 }
}
