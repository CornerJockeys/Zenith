import {it,expect} from 'vitest';
import {createStatusBridge} from '../src/integrations/status-bridge.js';
import {DEVELOPMENT_COMMAND_SCHEMA} from '../src/integrations/development-command-protocol.js';
const token='a'.repeat(64),developmentToken='b'.repeat(64);
const actor='123456789012345678',requestId='12345678-1234-4234-8234-123456789012';
const command={schema:DEVELOPMENT_COMMAND_SCHEMA,leagueId:'Zenith',discordUserId:actor,requestId,action:'status',queueKey:null};
it('isolates the development status command on a separate loopback bearer; mutations fail closed',async()=>{
 let reads=0,resolveCalls=0,identityChanged=false;
 const bridge=createStatusBridge({token,port:0,leagueId:'Zenith',queuesEnabled:true,
  development:{token:developmentToken,queueKey:'development'},
  resolve:async(id)=>{resolveCalls++;return id===actor?{playerId:identityChanged?'TM2':'TM1',discordId:id,leagueName:'Test',division:null}:null;},
  read:async()=>{reads++;return {queues:[{queueKey:'development',joinedAt:new Date('2026-12-17T00:00:00.000Z')}],sessions:[],truncated:false};}
 });
 const port=await bridge.start();
 const call=(payload:object=command,authorization=developmentToken,path='/internal/v1/development-command')=>fetch('http://127.0.0.1:'+port+path,{method:'POST',
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+authorization},body:JSON.stringify(payload)});
 try{
  expect((await call(command,token)).status).toBe(401);
  expect((await call(command,developmentToken,'/internal/v1/player-status')).status).toBe(401);
  expect((await call({...command,action:'join',queueKey:'development'})).status).toBe(503);
  expect((await call({...command,action:'checkin'})).status).toBe(503);
  expect((await call({...command,queueKey:'ML'})).status).toBe(400);
  expect(reads).toBe(0);
  const response=await call();expect(response.status).toBe(200);
  const data=await response.json();
  expect(data.schema).toBe('zenith.development-command-result.v1');
  expect(data.requestId).toBe(requestId);
  expect(data.queues).toHaveLength(1);
  expect(JSON.stringify(data)).not.toContain(actor);
  expect(reads).toBe(1);
  expect(resolveCalls).toBe(2);
  identityChanged=true;expect((await call()).status).toBe(200);
 }finally{await bridge.stop();}
});
it('rejects token reuse across production and isolated command bridge',()=>{
 expect(()=>createStatusBridge({token,port:0,leagueId:'Zenith',queuesEnabled:true,
  development:{token,queueKey:'development'},resolve:async()=>null,read:async()=>({queues:[],sessions:[],truncated:false})
 })).toThrow(/Invalid development bridge credentials/);
});

it('headless beta listener exposes only the exact development route, even with ordinary credentials',async()=>{
 let reads=0;
 const bridge=createStatusBridge({token,port:0,leagueId:'Zenith',queuesEnabled:false,developmentOnly:true,hostedBetaIngress:true,
  development:{token:developmentToken,queueKey:'development'},resolve:async id=>({playerId:'TM1',leagueName:'Test',discordId:id,division:null}),read:async()=>{reads++;return {queues:[],sessions:[],truncated:false};}});
 const port=await bridge.start();
 const call=(path:string,auth:string,method='POST')=>fetch('http://127.0.0.1:'+port+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth},...(method==='POST'?{body:JSON.stringify(command)}:{})});
 try{
  for(const path of ['/','/internal/v1/player-status','/internal/v1/development-command?x=1','/internal/v1/development-command/'])expect((await call(path,token)).status).toBe(404);
  expect((await call('/internal/v1/player-status',developmentToken)).status).toBe(404);
  expect((await call('/internal/v1/development-command',token)).status).toBe(401);
  expect((await call('/internal/v1/development-command',developmentToken,'GET')).status).toBe(405);
  expect(reads).toBe(0);
  const result=await call('/internal/v1/development-command',developmentToken);
  expect(result.status).toBe(200);expect((await result.json()).queuesEnabled).toBe(false);expect(reads).toBe(1);
 }finally{await bridge.stop();}
});

it('refuses hosted ingress for a general status listener',()=>{
 expect(()=>createStatusBridge({token,port:0,leagueId:'Zenith',queuesEnabled:false,hostedBetaIngress:true,resolve:async()=>null,read:async()=>({queues:[],sessions:[],truncated:false})})).toThrow(/Hosted ingress/);
});
