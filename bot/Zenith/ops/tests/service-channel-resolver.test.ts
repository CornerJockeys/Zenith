import {describe,it,expect,vi} from 'vitest';
import {ChannelType,type Client,type Guild} from 'discord.js';
import {OpsChannelConfigClient} from '../src/integrations/channel-config-api.js';
import {OpsServiceChannelResolver,validateOpsServiceChannel} from '../src/discord/service-channel-resolver.js';
const guild='100000000000000101',bot='100000000000000102',role='100000000000000103',other='100000000000000104',channel='100000000000000105',legacy='100000000000000106',app='100000000000000107',token='a'.repeat(64);
const view=1n<<10n,send=1n<<11n,embed=1n<<14n,attach=1n<<15n,history=1n<<16n,manage=1n<<34n,privateThread=1n<<36n,threadSend=1n<<38n;
function fixture(){
 let perm=view|send|embed|attach|history|manage|privateThread|threadSend;
 const baseline=[{id:guild,type:0,allow:'0',deny:String(view)},{id:role,type:0,allow:String(view),deny:'0'}];
 let rows=baseline;
 const lookup=vi.fn(async(path:string)=>{
  if(path==='/oauth2/applications/@me')return {id:app};
  if(path==='/users/@me')return {id:bot,bot:true};
  if(path==='/channels/'+channel)return {id:channel,guild_id:guild,type:0,name:'fixture',permission_overwrites:rows};
  if(path==='/channels/'+legacy)return {id:legacy,guild_id:guild,type:0,name:'legacy',permission_overwrites:baseline};
  if(path==='/guilds/'+guild+'/members/'+bot)return {user:{id:bot},roles:[role]};
  if(path==='/guilds/'+guild+'/roles')return [{id:guild,permissions:String(view)},{id:role,permissions:String(perm)},{id:other,permissions:'0'}];
  throw Error('unexpected lookup');
 });
 return {lookup,remove:(bit:bigint)=>{perm&=~bit;},widen:()=>{rows=[...baseline,{id:other,type:0,allow:String(view),deny:'0'}];}};
}
describe('OPS purpose validation and route scope',()=>{
 const input={key:'ticket_transcripts',guildId:guild,channelId:channel,legacyChannelId:legacy,applicationId:app};
 it('checks actual app, attachment and privacy permissions',async()=>{
  const f=fixture();
  expect((await validateOpsServiceChannel(input,f.lookup)).botId).toBe(bot);
  f.remove(attach);
  await expect(validateOpsServiceChannel(input,f.lookup)).rejects.toThrow('destination_permissions_missing');
  const g=fixture();g.widen();
  await expect(validateOpsServiceChannel(input,g.lookup)).rejects.toThrow('destination_privacy_unconfirmed');
  await expect(validateOpsServiceChannel({...input,key:'ticket_staff.admissions',staffRoles:[role]},g.lookup)).rejects.toThrow('destination_privacy_unconfirmed');
  await expect(validateOpsServiceChannel({...input,applicationId:other},g.lookup)).rejects.toThrow('destination_application_mismatch');
 });
 it('checks private thread creation capability',async()=>{
  const f=fixture();f.remove(privateThread);
  await expect(validateOpsServiceChannel({...input,key:'ticket_parent'},f.lookup)).rejects.toThrow('destination_permissions_missing');
 });
 it('does not resolve a changed route, disabled route, or mismatched gateway bot',async()=>{
  const f=fixture();let count=0,disabled=false,changed=true;
  const api=new OpsChannelConfigClient('https://fixture.test',token,async()=>Response.json({schema:'zenith.ops-discord-destination.v1',key:'ticket_transcripts',guildId:guild,revision:0,mode:disabled?'disabled':'legacy',channelId:disabled?null:channel,state:disabled?'disabled':'candidate',scope:changed?String(++count):'stable'}));
  const fetchChannel=vi.fn(async()=>({id:channel,guildId:guild,type:ChannelType.GuildText}));
  const fakeGuild={id:guild,channels:{fetch:fetchChannel}} as unknown as Guild;
  const client={user:{id:bot}} as unknown as Client;
  const resolve=new OpsServiceChannelResolver(client,api,app,'fixture',f.lookup);
  await expect(resolve.resolve(fakeGuild,'ticket_transcripts',legacy)).rejects.toThrow('destination_revision_conflict');
  changed=false;
  expect((await resolve.resolve(fakeGuild,'ticket_transcripts',legacy))?.id).toBe(channel);
  expect(fetchChannel).toHaveBeenCalledWith(channel,{force:true});
  const wrong=new OpsServiceChannelResolver({user:{id:other}} as unknown as Client,api,app,'fixture',f.lookup);
  await expect(wrong.resolve(fakeGuild,'ticket_transcripts',legacy)).rejects.toThrow('destination_application_mismatch');
  disabled=true;const calls=fetchChannel.mock.calls.length;
  expect(await resolve.resolve(fakeGuild,'ticket_transcripts',legacy)).toBeNull();
  expect(fetchChannel).toHaveBeenCalledTimes(calls);
 });
});
