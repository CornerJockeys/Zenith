import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import type {ResolvedPlayerIdentity} from '../core/player-identity.js';
import {validateDevelopmentCommand,resolveDevelopmentActor,requiresDurableDeduplication,type DevelopmentCommand} from './development-command-protocol.js';
import type {PlayerSessionStatus} from '../persistence/player-session-status.js';
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,120}$/.test(v);
const pos=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
interface Options{developmentOnly?:boolean;hostedBetaIngress?:boolean;hostedPilotIngress?:boolean;token:string;port:number;leagueId:string;queuesEnabled:boolean;operationalState?:()=>Promise<'enabled'|'paused'|'disabled'>;development?:{token:string;queueKey:string;execute?:(command:DevelopmentCommand)=>Promise<{status:number;body:Record<string,unknown>}>};resolve:(discordId:string)=>Promise<ResolvedPlayerIdentity|null>;read:(leagueId:string,playerId:string,discordId:string)=>Promise<PlayerSessionStatus>}
const reply=(res:ServerResponse,status:number,value:unknown)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close'});res.end(JSON.stringify(value));};
export function createStatusBridge(o:Options){
 if(!/^[a-f0-9]{64}$/.test(o.token)||!Number.isInteger(o.port)||o.port<0||o.port>65535||!key(o.leagueId))throw Error('Invalid status bridge configuration');
 if((o.hostedBetaIngress||o.hostedPilotIngress)&&(!o.developmentOnly||!o.development)||o.hostedBetaIngress&&o.hostedPilotIngress)throw Error('Hosted ingress requires an isolated development-only listener');
 if(o.developmentOnly&&!o.development)throw Error('Isolated listener requires its development endpoint');
 if(o.development&&(!/^[a-f0-9]{64}$/.test(o.development.token)||o.development.token===o.token||!key(o.development.queueKey)))throw Error('Invalid development bridge credentials');
 const secret=Buffer.from('Bearer '+o.token),developmentSecret=o.development?Buffer.from('Bearer '+o.development.token):null;let active=0;
 const available=async()=>{if(!o.queuesEnabled)return false;if(!o.operationalState)return true;try{return await o.operationalState()==='enabled';}catch{return false;}};
 const handle=async(req:IncomingMessage,res:ServerResponse)=>{
  if(o.hostedPilotIngress&&req.url==='/internal/v1/pilot-health'&&req.method==='GET'){
   const supplied=Buffer.from(req.headers.authorization??'');
   if(!developmentSecret||supplied.length!==developmentSecret.length||!timingSafeEqual(supplied,developmentSecret)){reply(res,401,{error:'unauthorized'});return;}
   let state='disabled';try{state=await o.operationalState?.()??'disabled';}catch{}
   reply(res,200,{schema:'zenith.scrim-pilot-health.v1',queueKey:o.development?.queueKey,operationalState:state,competitiveCreditAllowed:false});return;
  }
  const development=req.url==='/internal/v1/development-command';
  if(o.developmentOnly&&!development){reply(res,404,{error:'not_found'});return;}
  const expected=development?developmentSecret:secret;
  const provided=Buffer.from(req.headers.authorization??'');
  if(!expected||provided.length!==expected.length||!timingSafeEqual(provided,expected)){reply(res,401,{error:'unauthorized'});return;}
  if(!development&&req.url!=='/internal/v1/player-status'){reply(res,404,{error:'not_found'});return;}
  if(req.method!=='POST'){reply(res,405,{error:'method_not_allowed'});return;}
  if(req.headers['content-type']!=='application/json'){reply(res,415,{error:'invalid_body'});return;}
  if(active>=8){reply(res,503,{error:'status_unavailable'});return;}
  active++;
  try{
   let size=0;const chunks:Buffer[]=[];
   for await(const chunk of req){const bytes=Buffer.from(chunk);size+=bytes.length;if(size>1024){reply(res,413,{error:'invalid_body'});return;}chunks.push(bytes);}
   let b;try{b=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{reply(res,400,{error:'invalid_scope'});return;}
   if(development){
    const validation=validateDevelopmentCommand(b,{leagueId:o.leagueId,queueKey:o.development!.queueKey,environment:o.hostedPilotIngress?'production-pilot':'testing'});
    if(!validation.ok){reply(res,400,{error:validation.error});return;}
    const command=validation.command;
    if(requiresDurableDeduplication(command.action)){
     if(!o.development?.execute){reply(res,503,{error:'durable_command_delivery_not_commissioned'});return;}
     const result=await o.development.execute(command);reply(res,result.status,result.body);return;
    }
    const actor=await resolveDevelopmentActor(command,o.resolve);
    if(!actor){reply(res,403,{error:'identity_unconfirmed'});return;}
    const snapshot=await o.read(o.leagueId,actor.playerId,command.discordUserId);
    const actorAfter=await resolveDevelopmentActor(command,o.resolve);
    if(!actorAfter||actorAfter.playerId!==actor.playerId){reply(res,403,{error:'identity_unconfirmed'});return;}
    const data={schema:'zenith.development-command-result.v1',requestId:command.requestId,action:'status',asOf:Math.floor(Date.now()/1000),queuesEnabled:await available(),truncated:snapshot.truncated,
     queues:snapshot.queues.slice(0,10).map(q=>({queueKey:q.queueKey,joinedAt:Math.floor(q.joinedAt.getTime()/1000)})),
     sessions:snapshot.sessions.slice(0,10).map(s=>({id:s.id,queueKey:s.queueKey,status:s.status,checkedIn:s.checkedIn,readyCount:s.readyCount,participantCount:s.participantCount}))};
    reply(res,200,data);return;
   }
   if(!b||Object.keys(b).sort().join(',')!=='discordUserId,leagueId,playerId,requestId'||b.leagueId!==o.leagueId||typeof b.playerId!=='string'||!/^TM[1-9]\d*$/.test(b.playerId)||!pos(Number(b.playerId.slice(2)))||typeof b.discordUserId!=='string'||!/^\d{5,32}$/.test(b.discordUserId)||typeof b.requestId!=='string'||!/^[a-f0-9-]{36}$/.test(b.requestId)){reply(res,400,{error:'invalid_scope'});return;}
   const owns=async()=>{const p=await o.resolve(b.discordUserId);return !!p&&p.playerId===b.playerId&&p.discordId===b.discordUserId;};
   if(!await owns()){reply(res,403,{error:'identity_unconfirmed'});return;}
   const snapshot=await o.read(o.leagueId,b.playerId,b.discordUserId),asOf=Math.floor(Date.now()/1000);
   if(!await owns()){reply(res,403,{error:'identity_unconfirmed'});return;}
   const queues=snapshot.queues.map(q=>({queueKey:q.queueKey,joinedAt:Math.floor(new Date(q.joinedAt).getTime()/1000)}));
   const sessions=snapshot.sessions.map(s=>({id:s.id,queueKey:s.queueKey,status:s.status,checkedIn:s.checkedIn,readyCount:s.readyCount,participantCount:s.participantCount}));
   reply(res,200,{schema:'zenith.coordinator-player-status.v1',requestId:b.requestId,asOf,queuesEnabled:await available(),truncated:snapshot.truncated,queues,sessions});
  }catch{reply(res,503,{error:'status_unavailable'});}finally{active--;}
 };
 const server=createServer({requestTimeout:5000,headersTimeout:4000,maxHeaderSize:4096},(req,res)=>{res.setTimeout(12000,()=>res.destroy());void handle(req,res);});
 server.maxConnections=16;server.maxRequestsPerSocket=1;
 return {start:()=>new Promise<number>((resolve,reject)=>{server.once('error',reject);server.listen(o.port,(o.hostedBetaIngress||o.hostedPilotIngress)?'0.0.0.0':'127.0.0.1',()=>{server.removeListener('error',reject);const address=server.address();if(!address||typeof address==='string'){reject(Error('Invalid listener address'));return;}resolve(address.port);});}),stop:()=>new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();})};
}
