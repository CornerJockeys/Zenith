import type {Client,Guild} from 'discord.js';
import type {PlayerRegistrationDiscordConfig,TicketingDiscordConfig} from '../config/platform.js';
import type {OpsServiceChannelResolver} from '../discord/service-channel-resolver.js';
const snow=(x:unknown):x is string=>typeof x==='string'&&/^[1-9]\d{9,24}$/.test(x);
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
export class OpsChannelActionClient{
 private readonly endpoint:string;
 constructor(baseUrl:string,private readonly token:string,private readonly app:string,private readonly client:Client,private readonly registration:PlayerRegistrationDiscordConfig,private readonly ticketing:TicketingDiscordConfig,private readonly resolver:Pick<OpsServiceChannelResolver,'resolve'>,private readonly botToken:string,private readonly transport:typeof fetch=fetch){
  const u=new URL(baseUrl);
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!/^[0-9a-f]{64}$/.test(token)||!snow(app)||!botToken.trim())throw Error('channel_action_unavailable');
  this.endpoint=u.origin+'/internal/v1/ops/discord-destination-actions';
 }
 private request(body:object){return this.transport(this.endpoint,{method:'POST',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json'},body:JSON.stringify({...body,applicationId:this.app}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});}
 private scope(key:string){
  if(key==='registration_log')return {guildId:this.registration.logGuildId,legacy:this.registration.logChannelId,staffRoles:null};
  if(key==='ticket_parent')return {guildId:this.ticketing.guildId,legacy:this.ticketing.openChannelId,staffRoles:null};
  if(key==='ticket_transcripts')return {guildId:this.ticketing.guildId,legacy:this.ticketing.transcriptChannelId,staffRoles:null};
  const t=this.ticketing.tags.find(t=>'ticket_staff.'+t.id===key);
  return t?{guildId:this.ticketing.staffGuildId,legacy:t.staffChannelId,staffRoles:t.staffRoleIds}:null;
 }
 async pollOnce(now=()=>Math.floor(Date.now()/1000)){
  const r=await this.request({operation:'claim'});if(!r.ok)throw Error('channel_action_unavailable');
  const raw=await r.text();if(raw.length>4096)throw Error('channel_action_unavailable');
  const v=JSON.parse(raw),a=v?.action;
  if(v?.schema!=='zenith.ops-channel-action.v1')throw Error('channel_action_unavailable');
  if(a===null)return;
  if(!a||!uuid(a.actionId)||a.applicationId!==this.app||!snow(a.channelId)||!Number.isSafeInteger(a.revision)||a.revision<1||typeof a.scope!=='string'||a.scope.length>1024||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=now()||a.expiresAt>now()+120||!['test','panel','adopt','retire'].includes(a.kind)||(a.kind!=='test'&&a.key!=='ticket_parent')||(['adopt','retire'].includes(a.kind)&&(!snow(a.targetChannelId)||!snow(a.targetMessageId)))||(a.kind==='adopt'&&a.targetChannelId!==a.channelId))throw Error('channel_action_invalid');
  const s=this.scope(a.key);
  let state='skipped',messageId:string|null=null;
  try{
   if(!s||s.guildId!==a.guildId)throw Error('channel_action_scope');
   const guild:Guild=await this.client.guilds.fetch(s.guildId);
   const channel=await this.resolver.resolve(guild,a.key,s.legacy,s.staffRoles,{revision:a.revision,scope:a.scope});
   if(!channel||channel.id!==a.channelId||now()>=a.expiresAt)throw Error('channel_action_scope');
   if(a.kind==='adopt'||a.kind==='retire'){
    // Exact bot-owned, single-purpose panel only. Never delete a message,
    // touch a ticket thread or edit an unrelated component.
    const discord='https://discord.com/api/v10/channels/'+a.targetChannelId;
    const request=(url:string,method='GET',body?:object)=>this.transport(url,{method,headers:{Authorization:'Bot '+this.botToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(10000)});
    const ch=await request(discord);if(!ch.ok)throw Error('panel_channel_unavailable');
    const data=await ch.json();if(data?.id!==a.targetChannelId||data.guild_id!==s.guildId||data.type!==0)throw Error('panel_channel_invalid');
    const url=discord+'/messages/'+a.targetMessageId;
    const response=await request(url);if(!response.ok)throw Error('panel_message_unavailable');
    const m=await response.json();
    const open=m?.components?.[0]?.components?.[0];
    if(m?.id!==a.targetMessageId||m.channel_id!==a.targetChannelId||!this.client.user?.id||m.author?.id!==this.client.user.id||m.author?.bot!==true||m.webhook_id||m.embeds?.length!==1||m.embeds[0]?.title!=='Zenith Support'||m.components?.length!==1||m.components[0]?.type!==1||m.components[0]?.components?.length!==1||open?.type!==2||open.custom_id!=='zenith-ticket:open')throw Error('panel_message_invalid');
    const permit=await this.request({operation:'authorize',actionId:a.actionId});
    if(!permit.ok||now()>=a.expiresAt)throw Error('channel_action_scope');
    if(a.kind==='adopt'){if(open.disabled===true)throw Error('panel_already_retired');state='sent';messageId=m.id;}
    else{
     state='uncertain';
     const edited=await request(url,'PATCH',{components:[],allowed_mentions:{parse:[]}});
     if(edited.ok){const receipt=await edited.json();if(receipt?.id===m.id&&receipt.channel_id===a.targetChannelId&&Array.isArray(receipt.components)&&receipt.components.length===0){state='sent';messageId=m.id;}}
     else if(edited.status>=400&&edited.status<500)state='failed';
    }
   }else{
   // Do not publish another panel if an existing one is found in recent history.
   // Older panels need deliberate operator reconciliation, not a blind retry.
   if(a.kind==='panel'){
    const recent=await channel.messages.fetch({limit:100,cache:false});
    if(recent.some(m=>m.author.id===this.client.user?.id&&m.components.some(row=>JSON.stringify(row.toJSON()).includes('"zenith-ticket:open"'))))throw Error('existing_ticket_panel');
   }
   const permit=await this.request({operation:'authorize',actionId:a.actionId});
   if(!permit.ok||now()>=a.expiresAt)throw Error('channel_action_scope');
   const body=a.kind==='test'?{content:'Zenith channel configuration test. No action is required.'}:{embeds:[{title:'Zenith Support',description:'Need help from league staff? Open a private ticket below. Choose a ticket type to create a private thread with the relevant staff.'}],components:[{type:1,components:[{type:2,style:3,custom_id:'zenith-ticket:open',label:'Open ticket'}]}]};
   state='uncertain';
   const sent=await this.transport('https://discord.com/api/v10/channels/'+channel.id+'/messages',{method:'POST',headers:{Authorization:'Bot '+this.botToken,'Content-Type':'application/json'},body:JSON.stringify({...body,allowed_mentions:{parse:[]},nonce:a.actionId.replace(/-/g,'').slice(0,24),enforce_nonce:true}),redirect:'error',signal:AbortSignal.timeout(10000)});
   if(sent.ok){const m=await sent.json();if(snow(m?.id)&&m.channel_id===channel.id){state='sent';messageId=m.id;}}
   else if(sent.status>=400&&sent.status<500)state='failed';
   }
  }catch{/* Never retry an ambiguous provider write. */}
  const done=await this.request({operation:'finish',actionId:a.actionId,state,messageId});
  if(!done.ok)throw Error('channel_action_unconfirmed');
 }
}
