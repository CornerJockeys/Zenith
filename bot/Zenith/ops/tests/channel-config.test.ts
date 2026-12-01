import {describe,it,expect,vi} from 'vitest';
import {OpsChannelConfigClient} from '../src/integrations/channel-config-api.js';
import {DiscordPlayerRegistrationAudit} from '../src/discord/player-registration-audit.js';
import type {Client} from 'discord.js';
import type {PlayerRecord} from '../src/integrations/player-registry-api.js';
const guild='100000000000000001',channel='100000000000000002',token='a'.repeat(64);
describe('OPS channel config read boundary',()=>{
 it('pins HTTPS, guild, exact key and does not cache or redirect',async()=>{
  const fetcher=vi.fn(async()=>Response.json({schema:'zenith.ops-discord-destination.v1',key:'ticket_parent',guildId:guild,revision:0,mode:'legacy',channelId:channel,state:'candidate',scope:'fixture'}));
  const api=new OpsChannelConfigClient('https://example.test',token,fetcher as typeof fetch);
  expect((await api.read('ticket_parent',guild)).channelId).toBe(channel);
  expect((await api.read('ticket_parent',guild)).channelId).toBe(channel);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith('https://example.test/internal/v1/ops/discord-destinations/ticket_parent',expect.objectContaining({redirect:'error',cache:'no-store'}));
  await expect(api.read('ticket_parent',channel)).rejects.toThrow('channel_config_unavailable');
  expect(()=>new OpsChannelConfigClient('http://example.test',token)).toThrow();
 });
 it('never falls back on unavailable or assigned responses',async()=>{
  const fetcher=vi.fn(async()=>new Response('',{status:503}));
  const api=new OpsChannelConfigClient('https://example.test',token,fetcher as typeof fetch);
  await expect(api.read('registration_log',guild)).rejects.toThrow('channel_config_unavailable');
 });
 it('updates registration roles even if the log is unavailable',async()=>{
  const roleAdd=vi.fn(async()=>undefined),roleRemove=vi.fn(async()=>undefined),nick=vi.fn(async()=>undefined),fetchChannel=vi.fn(async()=>{throw Error('unavailable');});
  const member={roles:{cache:{has:()=>false},add:roleAdd,remove:roleRemove},nickname:'old',setNickname:nick};
  const fakeGuild={members:{fetch:async()=>member},channels:{fetch:fetchChannel}};
  const c={guilds:{cache:{get:()=>fakeGuild}}} as unknown as Client;
  const audit=new DiscordPlayerRegistrationAudit(c,{logGuildId:guild,logChannelId:channel,registeredRoleId:channel,managerGuildId:guild,managerRoleIds:[]});
  const player={discordId:channel,tmid:'TM1',tmName:'Driver'} as PlayerRecord;
  const r=await audit.onRegistered(player,channel,true);
  expect(r.roleUpdated).toBe(true);expect(r.nicknameUpdated).toBe(true);expect(r.posted).toBe(false);expect(roleAdd).toHaveBeenCalledOnce();expect(nick).toHaveBeenCalledOnce();
  await audit.onRegistered(player,channel,false);
  expect(fetchChannel).toHaveBeenCalledOnce();
 });
});

