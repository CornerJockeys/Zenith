export type OpsDestination={key:string;guildId:string;revision:number;mode:'legacy'|'disabled'|'assigned';channelId:string|null;state:'candidate'|'disabled';scope:string;opsApplicationId:string|null};
const snow=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{9,24}$/.test(x);
export class OpsChannelConfigClient {
 private readonly origin:string;
 constructor(baseUrl:string,private readonly token:string,private readonly transport:typeof fetch=fetch){
  const url=new URL(baseUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/'||!/^[0-9a-f]{64}$/.test(token))throw Error('channel_config_unavailable');
  this.origin=url.origin;
 }
 // Uncached per-operation reads. Never use a locally remembered ID if the
 // service response is invalid, unavailable or scoped to a different guild.
 async read(key:string,guildId:string):Promise<OpsDestination>{
  if(!/^(registration_log|ticket_parent|ticket_transcripts|ticket_staff\.[a-z][a-z0-9_-]{0,63})$/.test(key)||!snow(guildId))throw Error('channel_config_unavailable');
  const r=await this.transport(this.origin+'/internal/v1/ops/discord-destinations/'+key,{method:'GET',headers:{Authorization:'Bearer '+this.token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store'});
  if(!r.ok)throw Error('channel_config_unavailable');
  const raw=await r.text();if(raw.length>4096)throw Error('channel_config_unavailable');
  const d=JSON.parse(raw);
  if(d?.schema!=='zenith.ops-discord-destination.v1'||d.key!==key||d.guildId!==guildId||!Number.isSafeInteger(d.revision)||d.revision<0||!['legacy','disabled','assigned'].includes(d.mode)||typeof d.scope!=='string'||d.scope.length>1024||(d.revision>0&&!snow(d.opsApplicationId))||!(d.state==='candidate'&&['legacy','assigned'].includes(d.mode)&&snow(d.channelId)||d.state==='disabled'&&d.channelId===null))throw Error('channel_config_unavailable');
  return {key,guildId,revision:d.revision,mode:d.mode,state:d.state,channelId:d.channelId,scope:d.scope,opsApplicationId:d.opsApplicationId??null};
 }
}
