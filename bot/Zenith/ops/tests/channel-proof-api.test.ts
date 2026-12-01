import {describe,it,expect,vi} from 'vitest';
import {OpsChannelProofClient} from '../src/integrations/channel-proof-api.js';
const guild='100000000000000101',app='100000000000000102',channel='100000000000000103',legacy='100000000000000104',token='c'.repeat(64);
const registration={logGuildId:guild,logChannelId:legacy,registeredRoleId:legacy,managerGuildId:guild,managerRoleIds:[]};
const ticketing={guildId:guild,openChannelId:legacy,transcriptChannelId:legacy,staffGuildId:guild,tags:[]};
const c={proofId:'12345678-1234-4234-8234-123456789012',key:'ticket_transcripts',revision:1,guildId:guild,channelId:channel,legacyChannelId:legacy,mode:'assigned',applicationId:app,expiresAt:120};
describe('OPS proof polling',()=>{
 it('validates exact challenge and returns only attestation',async()=>{
  const prove=vi.fn(async()=>undefined);
  const transport=vi.fn(async(_url:unknown,init?:RequestInit)=>init?.method==='POST'?Response.json({state:'verified'}):Response.json({schema:'zenith.ops-channel-proof.v1',challenge:c}));
  const client=new OpsChannelProofClient('https://fixture.test',token,app,registration,ticketing,{prove},transport as typeof fetch);
  await client.pollOnce(()=>10);
  expect(prove).toHaveBeenCalledWith('ticket_transcripts',guild,channel,legacy,null);
  expect(JSON.parse(String(transport.mock.calls[1][1]?.body))).toEqual({proofId:c.proofId,applicationId:app,verified:true});
 });
 it('rejects wrong guild without validating or attesting',async()=>{
  const prove=vi.fn(async()=>undefined);
  const transport=vi.fn(async()=>Response.json({schema:'zenith.ops-channel-proof.v1',challenge:{...c,guildId:channel}}));
  const client=new OpsChannelProofClient('https://fixture.test',token,app,registration,ticketing,{prove},transport as typeof fetch);
  await expect(client.pollOnce(()=>10)).rejects.toThrow('channel_proof_scope_mismatch');
  expect(prove).not.toHaveBeenCalled();expect(transport).toHaveBeenCalledOnce();
 });
});
