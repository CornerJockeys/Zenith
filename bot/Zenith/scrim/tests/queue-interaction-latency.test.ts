import {expect,it,vi} from 'vitest';
import type {ChatInputCommandInteraction} from 'discord.js';
import {InteractionHandler,type InteractionHandlerDeps} from '../src/discord/interaction-handler.js';

const actor='123456789012345678',guild='123456789012345679';
const development={queueKey:'development' as const,queueSize:4 as const,maps:[{order:1,key:'map-one',uid:'operator-map-uid',name:'Test Map'}]};
const user={playerId:'TM1',discordId:actor,leagueName:'Tester',division:'ML'};
function setup(command:'queue'|'checkin',action:'join'|'leave'|'retry'='join',queueOps:Record<string,unknown>={}){
 const events:string[]=[];
 const deferReply=vi.fn(async()=>{events.push('defer');});
 const editReply=vi.fn(async()=>{events.push('edit');});
 const followUp=vi.fn(async()=>{events.push('followup');});
 const reply=vi.fn(async()=>{events.push('reply');});
 const resolveByDiscordId=vi.fn(async()=>{events.push('resolve');return user;});
 const getSubcommand=vi.fn(()=>action);
 const getString=vi.fn(()=>development.queueKey);
 const interaction={commandName:command,guildId:guild,user:{id:actor},
  options:{getSubcommand,getString},deferReply,editReply,followUp,reply,deferred:false,replied:false
 } as unknown as ChatInputCommandInteraction;
 const queueService={
  join:vi.fn(async()=>{events.push('join');return {formedScrim:null,queueProgress:{players:3,capacity:4}};}),
  retryFormation:vi.fn(async()=>{events.push('retry');return null;}),
  leave:vi.fn(async()=>{events.push('leave');return true;}),
  checkInCurrent:vi.fn(async()=>{events.push('checkin');return {id:'scrim-1',status:'checkin',participants:[{playerId:'TM1',checkedInAt:new Date()}]};}),
  ...queueOps
 };
 const handler=new InteractionHandler({developmentQueue:development,recordingGuildIds:[guild],
  playerIdentityResolver:{resolveByDiscordId},queueService,
 } as unknown as InteractionHandlerDeps);
 return {interaction,handler,queueService,deferReply,editReply,followUp,reply,events,resolveByDiscordId};
}

it('acknowledges join before identity or coordinator I/O without leaking player errors',async()=>{
 const x=setup('queue');
 await x.handler.handle(x.interaction);
 expect(x.events).toEqual(['defer','resolve','join','edit']);
 expect(x.deferReply).toHaveBeenCalledWith({ephemeral:true});
 expect(x.reply).not.toHaveBeenCalled();
 expect(x.followUp).not.toHaveBeenCalled();
 expect(x.editReply).toHaveBeenCalledWith(expect.objectContaining({content:expect.stringContaining('joined the development queue — 3/4')}));
});

it('notifies a formed scrim publicly only after a private acknowledged result',async()=>{
 const formed={id:'scrim-1',participants:[{discordUserId:actor},{discordUserId:'123456789012345680'}]};
 const x=setup('queue','join',{join:vi.fn(async()=>({formedScrim:formed}))});
 await x.handler.handle(x.interaction);
 expect(x.events).toEqual(['defer','resolve','edit','followup']);
 expect(x.editReply).toHaveBeenCalledWith(expect.objectContaining({content:expect.stringContaining('scrim-1')}));
 expect(x.followUp).toHaveBeenCalledWith(expect.objectContaining({
  ephemeral:false,allowedMentions:{parse:[],users:[actor,'123456789012345680']}
 }));
});

it('acknowledges check-in privately before backend I/O',async()=>{
 const x=setup('checkin');
 await x.handler.handle(x.interaction);
 expect(x.events).toEqual(['defer','resolve','checkin','edit']);
 expect(x.deferReply).toHaveBeenCalledWith({ephemeral:true});
 expect(x.followUp).not.toHaveBeenCalled();
});

it('does not publicize an unavailable or invalid identity',async()=>{
 const x=setup('queue','join');
 x.resolveByDiscordId.mockImplementationOnce(async()=>{x.events.push('resolve');return null as never;});
 await x.handler.handle(x.interaction);
 expect(x.events).toEqual(['defer','resolve','edit']);
 expect(x.editReply).toHaveBeenCalledWith(expect.objectContaining({content:expect.stringContaining('could not find')}));
 expect(x.followUp).not.toHaveBeenCalled();
});
