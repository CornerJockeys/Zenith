import {describe,it,expect,vi} from 'vitest';
import type {Client} from 'discord.js';
import {OpsChannelActionClient} from '../src/integrations/channel-action-api.js';
const g='100000000000000101',app='100000000000000102',ch='100000000000000103',token='d'.repeat(64);
const registration={logGuildId:g,logChannelId:ch,registeredRoleId:ch,managerGuildId:g,managerRoleIds:[]};
const ticketing={guildId:g,openChannelId:ch,transcriptChannelId:ch,staffGuildId:g,tags:[]};
const a={actionId:'12345678-1234-4234-8234-123456789012',key:'registration_log',revision:1,scope:'fixture',guildId:g,channelId:ch,applicationId:app,kind:'test',expiresAt:120};
describe('OPS channel action execution',()=>{
 it('sends fixed text exactly once after validation; lost POST is uncertain',async()=>{
  const calls:string[]=[];
  const transport=vi.fn(async(url:unknown,init?:RequestInit)=>{
   const b=JSON.parse(String(init?.body));calls.push(b.operation??'discord');
   if(b.operation==='claim')return Response.json({schema:'zenith.ops-channel-action.v1',action:a});
   if(b.operation==='authorize')return Response.json({authorized:true});
   if(b.operation==='finish'){expect(b.state).toBe('uncertain');expect(b.messageId).toBeNull();return Response.json({state:'uncertain'});}
   expect(String(url)).toBe('https://discord.com/api/v10/channels/'+ch+'/messages');expect(b.content).toBe('Zenith channel configuration test. No action is required.');expect(b.allowed_mentions).toEqual({parse:[]});throw Error('lost acknowledgement');
  });
  const client={guilds:{fetch:async()=>({id:g})}} as unknown as Client;
  const resolve=vi.fn(async()=>({id:ch})) as any;
  await new OpsChannelActionClient('https://fixture.test',token,app,client,registration,ticketing,{resolve},'fixture',transport as typeof fetch).pollOnce(()=>10);
  expect(calls).toEqual(['claim','authorize','discord','finish']);
  expect(resolve.mock.calls[0][4]).toEqual({revision:1,scope:'fixture'});
 });
});
