import type {PlayerRegistrationDiscordConfig,TicketingDiscordConfig} from '../config/platform.js';
import type {OpsServiceChannelResolver} from '../discord/service-channel-resolver.js';
type Challenge={proofId:string;key:string;revision:number;guildId:string;channelId:string|null;legacyChannelId:string|null;mode:'legacy'|'disabled'|'assigned';applicationId:string;expiresAt:number};
const snow=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{9,24}$/.test(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
export class OpsChannelProofClient {
 private readonly endpoint:string;
 constructor(baseUrl:string,private readonly token:string,private readonly applicationId:string,private readonly registration:PlayerRegistrationDiscordConfig,private readonly ticketing:TicketingDiscordConfig,private readonly resolver:Pick<OpsServiceChannelResolver,'prove'>,private readonly transport:typeof fetch=fetch){
  const url=new URL(baseUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||!/^[0-9a-f]{64}$/.test(token)||!snow(applicationId))throw Error('channel_proof_unavailable');
  this.endpoint=url.origin+'/internal/v1/ops/discord-destination-proofs';
 }
 private request(method:string,body?:unknown){
  return this.transport(this.endpoint,{method,headers:{Authorization:'Bearer '+this.token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
 }
 private scope(key:string){
  if(key==='registration_log')return {guildId:this.registration.logGuildId,legacyChannelId:this.registration.logChannelId,staffRoles:null};
  if(key==='ticket_parent')return {guildId:this.ticketing.guildId,legacyChannelId:this.ticketing.openChannelId,staffRoles:null};
  if(key==='ticket_transcripts')return {guildId:this.ticketing.guildId,legacyChannelId:this.ticketing.transcriptChannelId,staffRoles:null};
  const tag=this.ticketing.tags.find(t=>'ticket_staff.'+t.id===key);
  return tag?{guildId:this.ticketing.staffGuildId,legacyChannelId:tag.staffChannelId,staffRoles:tag.staffRoleIds}:null;
 }
 async pollOnce(now=()=>Math.floor(Date.now()/1000)){
  const r=await this.request('GET');if(!r.ok)throw Error('channel_proof_unavailable');
  const raw=await r.text();if(raw.length>4096)throw Error('channel_proof_unavailable');
  const v=JSON.parse(raw);
  if(v?.schema!=='zenith.ops-channel-proof.v1')throw Error('channel_proof_unavailable');
  if(v.challenge===null)return;
  const c=v.challenge as Challenge;
  if(!c||!uuid(c.proofId)||c.applicationId!==this.applicationId||!Number.isSafeInteger(c.revision)||c.revision<1||!Number.isSafeInteger(c.expiresAt)||c.expiresAt<=now()||c.expiresAt>now()+120||!['legacy','disabled','assigned'].includes(c.mode))throw Error('channel_proof_unavailable');
  const scope=this.scope(c.key);
  if(!scope||c.guildId!==scope.guildId||c.legacyChannelId!==scope.legacyChannelId||(c.mode==='disabled'?c.channelId!==null:c.mode==='legacy'?c.channelId!==scope.legacyChannelId:!snow(c.channelId)))throw Error('channel_proof_scope_mismatch');
  let verified=false;
  try{await this.resolver.prove(c.key,scope.guildId,c.channelId,scope.legacyChannelId,scope.staffRoles);verified=true;}catch{}
  if(c.expiresAt<=now())return;
  const result=await this.request('POST',{proofId:c.proofId,applicationId:this.applicationId,verified});
  if(!result.ok)throw Error('channel_proof_unavailable');
 }
}
